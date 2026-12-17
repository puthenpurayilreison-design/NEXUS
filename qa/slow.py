# tiny range-capable server with a speed limit: /slow/<kbps>/<file>
import http.server, os, time, urllib.parse, sys
ROOT=sys.argv[1]
class H(http.server.BaseHTTPRequestHandler):
    protocol_version='HTTP/1.1'
    def log_message(self,*a): pass
    def do_HEAD(self): self.go(False)
    def do_GET(self): self.go(True)
    def go(self,body):
        p=urllib.parse.unquote(urllib.parse.urlparse(self.path).path); rate=0
        if p.startswith('/slow/'):
            _,_,r,rest=p.split('/',3); rate=int(r)*1024; p='/'+rest
        f=os.path.join(ROOT,p.lstrip('/'))
        if p=='/403': return self.err(403)
        if p=='/hang': time.sleep(3600)
        if not os.path.isfile(f): return self.err(404)
        size=os.path.getsize(f); a,b=0,size-1; code=200
        rg=self.headers.get('Range')
        if rg and rg.startswith('bytes='):
            x,y=(rg[6:].split(',')[0].split('-')+[''])[:2]
            if x: a=int(x); b=int(y) if y else size-1
            else: a=size-int(y)
            if a>=size: return self.err(416)
            code=206
        import mimetypes
        self.send_response(code); self.send_header('Content-Type',mimetypes.guess_type(f)[0] or 'application/octet-stream')
        self.send_header('Content-Length',str(b-a+1)); self.send_header('Accept-Ranges','bytes')
        if code==206: self.send_header('Content-Range',f'bytes {a}-{b}/{size}')
        self.end_headers()
        if not body: return
        with open(f,'rb') as fh:
            fh.seek(a); left=b-a+1
            try:
                while left>0:
                    n=min(left, 16384 if rate else 1<<18); d=fh.read(n)
                    if not d: break
                    self.wfile.write(d); left-=len(d)
                    if rate: time.sleep(len(d)/rate)
            except (BrokenPipeError,ConnectionResetError): pass
    def err(self,c):
        self.send_response(c); self.send_header('Content-Length','0'); self.end_headers()
http.server.ThreadingHTTPServer(('127.0.0.1',8898),H).serve_forever()
