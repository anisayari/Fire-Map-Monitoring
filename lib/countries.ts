export type CountryCode =
  | "FR"
  | "ES"
  | "PT"
  | "IT"
  | "GR"
  | "DE"
  | "HR"
  | "SI"
  | "BA"
  | "ME"
  | "AL"
  | "TR"
  | "MA"
  | "DZ"
  | "TN"
  | "GB"
  | "IE"
  | "BE"
  | "NL";

export type AppLanguage = "fr" | "en" | "es" | "it";

export interface CountrySourceCoverage {
  firms: boolean;
  sentinel: boolean;
  meteosat: boolean;
  effis: boolean;
  aircraft: boolean;
}

export interface MonitoredCountry {
  code: CountryCode;
  iso3: string;
  names: Record<AppLanguage, string>;
  bbox: [number, number, number, number];
  center: [number, number];
  zoom: number;
  coverage: CountrySourceCoverage;
}

const GLOBAL_SATELLITE_COVERAGE = {
  firms: true,
  sentinel: true,
  meteosat: true,
  aircraft: false,
} as const;

export const MONITORED_COUNTRIES: readonly MonitoredCountry[] = [
  {
    code: "FR",
    iso3: "FRA",
    names: { fr: "France", en: "France", es: "Francia", it: "Francia" },
    bbox: [-5.6, 41, 9.8, 51.5],
    center: [46.6, 2.4],
    zoom: 6,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: true, aircraft: true },
  },
  {
    code: "ES",
    iso3: "ESP",
    names: { fr: "Espagne", en: "Spain", es: "España", it: "Spagna" },
    bbox: [-9.4, 35.8, 3.4, 43.9],
    center: [40.25, -3.7],
    zoom: 6,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: true },
  },
  {
    code: "PT",
    iso3: "PRT",
    names: { fr: "Portugal", en: "Portugal", es: "Portugal", it: "Portogallo" },
    bbox: [-9.6, 36.9, -6.1, 42.2],
    center: [39.6, -8],
    zoom: 7,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: true },
  },
  {
    code: "IT",
    iso3: "ITA",
    names: { fr: "Italie", en: "Italy", es: "Italia", it: "Italia" },
    bbox: [6.6, 35.4, 18.6, 47.2],
    center: [42.8, 12.8],
    zoom: 6,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: true },
  },
  {
    code: "GR",
    iso3: "GRC",
    names: { fr: "Grèce", en: "Greece", es: "Grecia", it: "Grecia" },
    bbox: [19.3, 34.7, 28.3, 41.8],
    center: [39, 22.2],
    zoom: 6,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: true },
  },
  {
    code: "DE",
    iso3: "DEU",
    names: { fr: "Allemagne", en: "Germany", es: "Alemania", it: "Germania" },
    bbox: [5.8, 47.2, 15.1, 55.1],
    center: [51, 10.4],
    zoom: 6,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: true },
  },
  {
    code: "HR",
    iso3: "HRV",
    names: { fr: "Croatie", en: "Croatia", es: "Croacia", it: "Croazia" },
    bbox: [13.4, 42.3, 19.5, 46.6],
    center: [45.1, 15.5],
    zoom: 7,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: true },
  },
  {
    code: "SI",
    iso3: "SVN",
    names: { fr: "Slovénie", en: "Slovenia", es: "Eslovenia", it: "Slovenia" },
    bbox: [13.3, 45.4, 16.7, 46.9],
    center: [46.15, 14.9],
    zoom: 8,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: true },
  },
  {
    code: "BA",
    iso3: "BIH",
    names: {
      fr: "Bosnie-Herzégovine",
      en: "Bosnia and Herzegovina",
      es: "Bosnia y Herzegovina",
      it: "Bosnia ed Erzegovina",
    },
    bbox: [15.7, 42.5, 19.7, 45.3],
    center: [44.1, 17.8],
    zoom: 7,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: true },
  },
  {
    code: "ME",
    iso3: "MNE",
    names: { fr: "Monténégro", en: "Montenegro", es: "Montenegro", it: "Montenegro" },
    bbox: [18.4, 41.8, 20.4, 43.6],
    center: [42.8, 19.3],
    zoom: 8,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: true },
  },
  {
    code: "AL",
    iso3: "ALB",
    names: { fr: "Albanie", en: "Albania", es: "Albania", it: "Albania" },
    bbox: [19.2, 39.6, 21.1, 42.7],
    center: [41.15, 20],
    zoom: 8,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: true },
  },
  {
    code: "TR",
    iso3: "TUR",
    names: { fr: "Turquie", en: "Türkiye", es: "Turquía", it: "Turchia" },
    bbox: [25.6, 35.8, 44.9, 42.2],
    center: [39, 35.2],
    zoom: 5,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: true },
  },
  {
    code: "MA",
    iso3: "MAR",
    names: { fr: "Maroc", en: "Morocco", es: "Marruecos", it: "Marocco" },
    bbox: [-13.2, 27.6, -1, 35.95],
    center: [31.8, -6.3],
    zoom: 6,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: false },
  },
  {
    code: "DZ",
    iso3: "DZA",
    names: { fr: "Algérie", en: "Algeria", es: "Argelia", it: "Algeria" },
    bbox: [-8.7, 18.9, 12, 37.2],
    center: [28, 2.8],
    zoom: 5,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: false },
  },
  {
    code: "TN",
    iso3: "TUN",
    names: { fr: "Tunisie", en: "Tunisia", es: "Túnez", it: "Tunisia" },
    bbox: [7.5, 30.2, 11.7, 37.6],
    center: [34, 9.4],
    zoom: 7,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: false },
  },
  {
    code: "GB",
    iso3: "GBR",
    names: {
      fr: "Royaume-Uni",
      en: "United Kingdom",
      es: "Reino Unido",
      it: "Regno Unito",
    },
    bbox: [-8.7, 49.8, 1.9, 59],
    center: [54.3, -2.5],
    zoom: 6,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: true },
  },
  {
    code: "IE",
    iso3: "IRL",
    names: { fr: "Irlande", en: "Ireland", es: "Irlanda", it: "Irlanda" },
    bbox: [-10.7, 51.3, -5.3, 55.5],
    center: [53.3, -8],
    zoom: 7,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: true },
  },
  {
    code: "BE",
    iso3: "BEL",
    names: { fr: "Belgique", en: "Belgium", es: "Bélgica", it: "Belgio" },
    bbox: [2.5, 49.4, 6.5, 51.6],
    center: [50.7, 4.6],
    zoom: 8,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: true },
  },
  {
    code: "NL",
    iso3: "NLD",
    names: { fr: "Pays-Bas", en: "Netherlands", es: "Países Bajos", it: "Paesi Bassi" },
    bbox: [3.2, 50.7, 7.3, 53.7],
    center: [52.2, 5.4],
    zoom: 8,
    coverage: { ...GLOBAL_SATELLITE_COVERAGE, effis: true },
  },
] as const;

export const DEFAULT_COUNTRY_CODE: CountryCode = "FR";

export function isCountryCode(value: string | null): value is CountryCode {
  return MONITORED_COUNTRIES.some((country) => country.code === value);
}

export function getCountry(code: CountryCode): MonitoredCountry {
  return (
    MONITORED_COUNTRIES.find((country) => country.code === code) ??
    MONITORED_COUNTRIES[0]
  );
}

export function getCountryName(
  code: CountryCode,
  language: AppLanguage,
): string {
  return getCountry(code).names[language];
}
