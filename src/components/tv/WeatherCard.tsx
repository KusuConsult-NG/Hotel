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
  if (weather.status === 'unavailable' || weather.currentTemp === null) {
    return (
      <div
        data-testid="weather-card"
        data-weather-status="unavailable"
        className="w-full rounded-2xl bg-black/35 px-7 py-6"
      >
        <div className="flex items-center gap-4">
          <Cloud className="h-10 w-10 shrink-0 text-slate-300/70" aria-hidden="true" />
          <div>
            <p className="text-[1.5rem] font-medium leading-tight text-white/90">Weather unavailable</p>
            <p className="text-[1.25rem] text-white/60">{weather.locationLabel}</p>
          </div>
        </div>
      </div>
    );
  }

  const updated = formatUpdated(weather.updatedAt, weather.timeZone);
  return (
    <div
      data-testid="weather-card"
      data-weather-status={weather.status}
      className="w-full rounded-2xl bg-black/35 px-7 py-6"
    >
      <div className="flex items-center gap-4">
        <WeatherIcon condition={weather.condition ?? 'cloudy'} className="h-12 w-12 shrink-0" />
        <span className="text-[3.5rem] font-light leading-none tracking-tight text-white">{weather.currentTemp}°</span>
        <p className="min-w-0 text-[1.25rem] leading-snug text-white/80">Now · {weather.locationLabel}</p>
      </div>

      {weather.days.length > 0 && (
        <div className="mt-5 grid grid-cols-3 gap-3">
          {weather.days.map((day) => (
            <div key={day.date || day.label}>
              <span className="text-[1.25rem] text-white/80">{day.label}</span>
              <div className="mt-1 flex items-center gap-2 text-[1.25rem]">
                <WeatherIcon condition={day.condition} className="h-7 w-7 shrink-0" />
                <span>
                  <span className="font-semibold text-white">{day.high}°</span>{' '}
                  <span className="text-white/65">{day.low}°</span>
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="mt-4 flex justify-between gap-3 text-[1rem]">
        <span className={weather.status === 'stale' ? 'text-amber-200/90' : 'text-white/55'}>
          {updated ? `${weather.status === 'stale' ? 'Last updated' : 'Updated'} ${updated}` : ''}
        </span>
        <span className="text-white/55">{weather.provider}</span>
      </div>
    </div>
  );
}
