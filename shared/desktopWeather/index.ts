/** The weather at the place a paired desktop has saved, for the app. One read, on a tap. No dependency, no platform API. */
export { createDesktopWeather, EMPTY, type DesktopWeathers, type Sighting, type WeatherProblem, type WeatherState } from "./weather.ts";
export { readWeather, type Weather, type WeatherReading } from "./read.ts";
export { age, before, closed, isOld, lines, none, OLD_MS, problemWords, spoken, undated, type Line, type Words } from "./words.ts";
