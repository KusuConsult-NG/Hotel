import { Cloud, CloudRain, CloudSun, Moon, Sun } from 'lucide-react';
import type { WeatherDay, WeatherForecast } from '../../../server/types';

function WeatherIcon({
  condition,
  className = 'h-5 w-5',
}: {
  condition: WeatherDay['condition'];
  className?: string;
}) {
  switch (condition) {
    case 'clear_night':
      return <Moon className={`${className} text-amber-200`} />;
    case 'clear_day':
      return <Sun className={`${className} text-amber-300`} />;
    case 'partly_cloudy':
      return <CloudSun className={`${className} text-amber-200`} />;
    case 'rain':
      return <CloudRain className={`${className} text-sky-300`} />;
    default:
      return <Cloud className={`${className} text-slate-200`} />;
  }
}

function formatUpdated(iso: string | null, timeZone?: string): string | null {
  if (!iso) return null;
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: timeZone || undefined,
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));
  } catch {
    return null;
  }
}

/**
 * Weather is never fabricated (AUD-014): when the provider has not answered the card
 * says so, and stale data is labelled with the time it was actually fetched.
 */
export function WeatherCard({ weather }: { weather: WeatherForecast }) {
  // Sits right-aligned under the clock: now, then the next days, then where it came from.
  if (weather.status === 'unavailable' || weather.currentTemp === null) {
    return (
      <div data-testid="weather-card" data-weather-status="unavailable" className="text-right">
        <p className="flex items-center justify-end gap-3 text-[1.375rem] text-white/75">
          <Cloud className="h-7 w-7 shrink-0 text-white/55" aria-hidden="true" />
          Weather unavailable
        </p>
        <p className="mt-1 text-[1.25rem] text-white/55">{weather.locationLabel}</p>
      </div>
    );
  }

  const updated = formatUpdated(weather.updatedAt, weather.timeZone);
  return (
    <div data-testid="weather-card" data-weather-status={weather.status} className="text-right">
      <p className="flex items-center justify-end gap-3">
        <span className="text-[1.25rem] text-white/70">{weather.locationLabel}</span>
        <WeatherIcon condition={weather.condition ?? 'cloudy'} className="h-9 w-9 shrink-0" />
        <span className="text-[2.25rem] font-semibold leading-none text-white">{weather.currentTemp}°</span>
      </p>
      {weather.days.length > 0 && (
        <p className="mt-3 flex flex-wrap justify-end gap-x-6 gap-y-1 text-[1.25rem]">
          {weather.days.map((day) => (
            <span key={day.date || day.label} className="flex items-center gap-2">
              <span className="text-white/70">{day.label}</span>
              <WeatherIcon condition={day.condition} className="h-6 w-6 shrink-0" />
              <span className="font-semibold text-white">{day.high}°</span>
              <span className="text-white/60">{day.low}°</span>
            </span>
          ))}
        </p>
      )}
      <p className={`mt-2 text-[1rem] ${weather.status === 'stale' ? 'text-amber-200/90' : 'text-white/55'}`}>
        {updated ? `${weather.status === 'stale' ? 'Last updated' : 'Updated'} ${updated} · ` : ''}
        {weather.provider}
      </p>
    </div>
  );
}
