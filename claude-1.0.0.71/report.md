# Release 1.0.0.71, result for 004bb49

- OK: engine-tests-linux
- OK: engine-tests-windows
- OK: wine-shutdown
- FAILED: browser-e2e
- OK: build-linux
- OK: build-windows
- OK: official-shots
- OK: collect
- OK: wine-final
- not done: publish

## What failed
```
!!   FAIL wolf: no jumps normal 1.26, worst {"alone":2.9,"pointer":9.05,"full":6.48,"size":4.25,"phase":0.84,"theme":0.46}, frames 281
!!   FAIL the body is as large as the list [{"l":643.1110229492188,"w":399.61236572265625,"y":14,"h":155.56707763671875},[644.7171630859375,396.4000244140625,14,155.57144165039062]]
island: CRASH exit=1
  FAIL wolf: no jumps normal 1.26, worst {"alone":2.9,"pointer":9.05,"full":6.48,"size":4.25,"phase":0.84,"theme":0.46}, frames 281
  FAIL the body is as large as the list [{"l":643.1110229492188,"w":399.61236572265625,"y":14,"h":155.56707763671875},[644.7171630859375,396.4000244140625,14,155.57144165039062]]
```
