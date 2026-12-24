// A stand-in for Open-Meteo, for the tests of Home: two cities, one forecast, and a place where it never answers well.
import http from 'http';
const two = (n) => String(n).padStart(2, '0');
export const seen = { places: 0, forecasts: 0, last: '' };
export function start(port = 4198) {
  const server = http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x'), send = (s, d) => { r.writeHead(s, { 'content-type': 'application/json' }); r.end(JSON.stringify(d)); };
    if (u.pathname.endsWith('/seen')) return send(200, seen);
    if (u.pathname.endsWith('/search')) {
      seen.places += 1;
      const w = (u.searchParams.get('name') ?? '').toLowerCase(), all = [{ name: 'Ravenna', admin1: 'Emilia-Romagna', country: 'Italia', latitude: 44.41, longitude: 12.2 }, { name: 'Ravenna', admin1: 'Ohio', country: 'Stati Uniti', latitude: 41.16, longitude: -81.24 }, { name: 'Brokentown', admin1: '', country: 'Nowhere', latitude: 1, longitude: 1 }];
      return send(200, { results: all.filter((p) => p.name.toLowerCase().startsWith(w)) });
    }
    seen.forecasts += 1; seen.last = u.search;
    if (u.searchParams.get('latitude') === '1.00') return send(200, { error: true, reason: 'no' });
    const d0 = new Date(), day = (n) => { const d = new Date(d0); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; }, time = Array.from({ length: 168 }, (_, i) => `${day(Math.floor(i / 24))}T${two(i % 24)}:00`);
    return send(200, {
      timezone: 'Europe/Rome', current: { time: `${day(0)}T${two(d0.getHours())}:${two(Math.floor(d0.getMinutes() / 15) * 15)}`, temperature_2m: 6.4, apparent_temperature: 3.9, relative_humidity_2m: 82, is_day: 1, precipitation: 0, weather_code: 61, wind_speed_10m: 11.2 },
      hourly: { time, temperature_2m: time.map((_, i) => 5 + (i % 24) / 4), weather_code: time.map((_, i) => [0, 2, 3, 61][i % 4]), precipitation_probability: time.map((_, i) => i % 90), is_day: time.map((_, i) => (i % 24 > 7 && i % 24 < 17 ? 1 : 0)) },
      daily: { time: [0, 1, 2, 3, 4, 5, 6].map(day), weather_code: [61, 3, 0, 1, 45, 71, 95], temperature_2m_max: [9, 8, 11, 12, 10, 4, 7], temperature_2m_min: [2, 4, 3, 1, 2, -1, 3], sunrise: [0, 1, 2, 3, 4, 5, 6].map((n) => `${day(n)}T07:47`), sunset: [0, 1, 2, 3, 4, 5, 6].map((n) => `${day(n)}T16:35`), precipitation_probability_max: [70, 10, 0, 5, 20, 60, 80] },
    });
  });
  return new Promise((done) => server.listen(port, '127.0.0.1', () => done(server)));
}
if (import.meta.url === `file://${process.argv[1]}`) await start();
