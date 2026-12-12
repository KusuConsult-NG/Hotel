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

export function WeatherCard({ weather }: { weather: WeatherForecast }) {
  return (
    <div className="w-full rounded-2xl border border-white/15 bg-black/30 p-5 backdrop-blur-xl shadow-2xl">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <WeatherIcon condition={weather.condition} className="h-8 w-8" />
          <span className="text-4xl font-light tracking-tight text-white">
            {weather.currentTemp}°
          </span>
        </div>
        <div className="text-right">
          <p className="text-sm font-medium text-white/90">Now · {weather.locationLabel}</p>
        </div>
      </div>

      <div className="mt-3.5 grid grid-cols-3 gap-2 border-t border-white/10 pt-3.5">
        {weather.days.map((day) => (
          <div key={day.label} className="flex flex-col items-center text-center">
            <span className="text-xs font-medium text-white/80">{day.label}</span>
            <WeatherIcon condition={day.condition} className="my-1.5 h-6 w-6" />
            <div className="text-sm">
              <span className="font-semibold text-white">{day.high}°</span>{' '}
              <span className="text-white/65">{day.low}°</span>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-2.5 flex justify-end">
        <span className="text-xs tracking-wide text-white/55">{weather.provider}</span>
      </div>
    </div>
  );
}
