/** The weather of the city you choose. Only its coordinates leave this computer (nexus-core/src/weather.rs). */
import React, { useEffect, useState } from 'react';
import { Cloud, CloudDrizzle, CloudFog, CloudLightning, CloudMoon, CloudRain, CloudSnow, CloudSun, Droplets, Moon, Sun, Umbrella, Wind } from 'lucide-react';
import { nexusRpc } from '../../../api/client';
import { LANG } from '../../../utils/lang';
import { Blank, hourText, type FaceProps, type Icon } from './parts';

export interface Place { name: string; region: string; country: string; lat: number; lon: number }
interface Hour { time: string; temp: number; code: number; rain: number | null; day: boolean }
interface Day { date: string; code: number; max: number; min: number; rain: number | null; sunrise: string; sunset: string }
interface Now { time: string; temp: number; feels: number; humidity: number; wind: number; code: number; day: boolean; hours: Hour[]; days: Day[]; age_s: number }

/** The codes of the World Meteorological Organization, in words, with the sky that goes with them. */
export const skyOf = (code: number, day: boolean): { text: string; icon: Icon; sky: string } => {
  if (code === 0) return { text: day ? 'Sunny' : 'Clear', icon: day ? Sun : Moon, sky: day ? 'clear' : 'night' };
  if (code <= 2) return { text: code === 1 ? 'Mostly clear' : 'Partly cloudy', icon: day ? CloudSun : CloudMoon, sky: day ? 'clear' : 'night' };
  if (code === 3) return { text: 'Cloudy', icon: Cloud, sky: day ? 'grey' : 'night' };
  if (code <= 48) return { text: 'Fog', icon: CloudFog, sky: 'fog' };
  if (code <= 57) return { text: 'Drizzle', icon: CloudDrizzle, sky: 'rain' };
  if (code <= 67) return { text: code >= 66 ? 'Freezing rain' : code >= 65 ? 'Heavy rain' : 'Rain', icon: CloudRain, sky: 'rain' };
  if (code <= 77) return { text: 'Snow', icon: CloudSnow, sky: 'snow' };
  if (code <= 82) return { text: 'Showers', icon: CloudRain, sky: 'rain' };
  if (code <= 86) return { text: 'Snow showers', icon: CloudSnow, sky: 'snow' };
  return { text: code >= 96 ? 'Storm with hail' : 'Thunderstorm', icon: CloudLightning, sky: 'storm' };
};
const deg = (v: number): string => `${Math.round(v)}°`;
const seen = new Map<string, Now>();

export function useWeather(place: Place | null): { now: Now | null; error: string | null } {
  const key = place ? `${place.lat},${place.lon}` : '';
  const [v, setV] = useState<{ now: Now | null; error: string | null }>(() => ({ now: seen.get(key) ?? null, error: null }));
  useEffect(() => {
    if (!place) return undefined;
    let here = true, t = 0;
    const ask = () => {
      window.clearTimeout(t);
      if (document.hidden) return;
      nexusRpc<Now>('weather_at', { lat: place.lat, lon: place.lon }).then(
        (now) => { if (!here) return; seen.set(key, now); setV({ now, error: null }); t = window.setTimeout(ask, 20 * 60_000); },
        (e: unknown) => { if (!here) return; setV({ now: seen.get(key) ?? null, error: e instanceof Error ? e.message : 'No weather now.' }); t = window.setTimeout(ask, 3 * 60_000); }
      );
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    window.addEventListener('online', ask);
    return () => {
      here = false;
      window.clearTimeout(t);
      document.removeEventListener('visibilitychange', ask);
      window.removeEventListener('online', ask);
    };
  }, [key]);
  return v;
}

export const WeatherFace: React.FC<FaceProps> = ({ options, edit, w, h }) => {
  const place = (options.place as Place | undefined) ?? null, { now, error } = useWeather(place);
  if (!place) return <Blank icon={CloudSun} title="Weather" text="Only the city you choose is sent, never where you are" act="Choose a city" onAct={edit} />;
  if (!now) return error ? <Blank icon={Cloud} title={place.name} text={error} /> : <div className="hx hx-sky" data-sky="grey"><div className="hx-now"><strong>{place.name}</strong></div></div>;
  const s = skyOf(now.code, now.day), today = now.days[0], hours = now.hours.slice(1, w >= 5 ? 9 : 7), days = now.days.slice(1, Math.max(1, Math.floor((h - (w >= 3 ? 6.6 : 7)) / 1.5)) + 1);
  const low = Math.min(...now.days.map((d) => d.min)), high = Math.max(...now.days.map((d) => d.max)), I = s.icon;
  return (
    <div className="hx hx-sky" data-sky={s.sky}>
      <div className="hx-now">
        <span><strong>{place.name}</strong><b>{deg(now.temp)}</b></span>
        <span className="hx-is"><I size={26} /><strong>{s.text}</strong><small>{deg(today.max)} / {deg(today.min)}</small></span>
      </div>
      {w >= 3 && h < 12 && <ul className="hx-hours">{hours.map((x) => { const i = skyOf(x.code, x.day), H = i.icon; return <li key={x.time}><small>{hourText(Number(x.time.slice(11, 13)), 0).replace(/^0/, '')}</small><H size={16} /><strong>{deg(x.temp)}</strong></li>; })}</ul>}
      {w >= 3 && h >= 12 && (
        <p className="hx-facts"><span><Droplets size={13} /> {now.humidity}%</span><span><Wind size={13} /> {Math.round(now.wind)} km/h</span><span><Umbrella size={13} /> {today.rain ?? 0}%</span><span>Feels {deg(now.feels)}</span></p>
      )}
      {h >= 12 && (
        <ul className="hx-week hx-fit">{days.map((d) => { const i = skyOf(d.code, true), D = i.icon, from = (d.min - low) / Math.max(1, high - low), to = (d.max - low) / Math.max(1, high - low); return <li key={d.date}><strong>{new Date(`${d.date}T12:00`).toLocaleDateString(LANG, { weekday: 'short' })}</strong><D size={16} /><small>{deg(d.min)}</small><i><em style={{ left: `${from * 100}%`, right: `${(1 - to) * 100}%` }} /></i><small>{deg(d.max)}</small></li>; })}</ul>
      )}
      {(error || now.age_s > 5400) && <small className="hx-old">From {Math.max(1, Math.round(now.age_s / 3600))} h ago</small>}
    </div>
  );
};
