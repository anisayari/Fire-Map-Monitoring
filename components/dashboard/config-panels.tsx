"use client";

import {
  Bell,
  CloudSun,
  Database,
  ExternalLink,
  Flame,
  Globe2,
  Plane,
  Satellite,
  ShieldAlert,
  X,
} from "lucide-react";
import {
  getCountry,
  getCountryName,
  MONITORED_COUNTRIES,
  type AppLanguage,
  type CountryCode,
} from "@/lib/countries";
import {
  LANGUAGE_LABELS,
  translate,
} from "@/lib/i18n";
import type { DashboardRange } from "@/lib/types";

export type RefreshSourceId =
  | "nasa-viirs"
  | "sentinel-2"
  | "meteosat-frp"
  | "effis-burned-history"
  | "adsb-aircraft";

export type RefreshPreferences = Record<RefreshSourceId, number>;

export const DEFAULT_REFRESH_PREFERENCES: RefreshPreferences = {
  "nasa-viirs": 10,
  "sentinel-2": 60,
  "meteosat-frp": 15,
  "effis-burned-history": 60,
  "adsb-aircraft": 0.5,
};

const refreshSources = [
  { id: "nasa-viirs", label: "NASA FIRMS", coverage: "firms" },
  { id: "sentinel-2", label: "Sentinel-2", coverage: "sentinel" },
  { id: "meteosat-frp", label: "Meteosat", coverage: "meteosat" },
  { id: "effis-burned-history", label: "EFFIS", coverage: "effis" },
  { id: "adsb-aircraft", label: "ADS-B · aéronefs", coverage: "aircraft" },
] as const;

const refreshOptions = [0, 1, 5, 10, 15, 30, 60, 360, 720, 1_440];
const aircraftRefreshOptions = [0, 0.25, 0.5, 1, 5, 10, 15, 30, 60];
const observationRanges: DashboardRange[] = [1, 7, 14, 30];

function observationRangeLabel(
  language: AppLanguage,
  days: DashboardRange,
): string {
  if (days === 1) return "24 h";
  if (days === 7) return translate(language, "sevenDays");
  if (days === 14) return translate(language, "fourteenDays");
  return translate(language, "thirtyDays");
}

function refreshLabel(language: AppLanguage, minutes: number): string {
  if (minutes === 0) return translate(language, "never");
  if (minutes < 1) {
    return translate(language, "everySeconds", { count: minutes * 60 });
  }
  if (minutes === 60) return translate(language, "everyHour");
  if (minutes > 60) {
    return translate(language, "everyHours", { count: minutes / 60 });
  }
  return translate(language, "everyMinutes", { count: minutes });
}

export function SettingsPanel({
  language,
  countryCode,
  observationDays,
  refreshPreferences,
  onLanguageChange,
  onCountryChange,
  onObservationDaysChange,
  onRefreshChange,
  onClose,
}: {
  language: AppLanguage;
  countryCode: CountryCode;
  observationDays: DashboardRange;
  refreshPreferences: RefreshPreferences;
  onLanguageChange: (language: AppLanguage) => void;
  onCountryChange: (country: CountryCode) => void;
  onObservationDaysChange: (days: DashboardRange) => void;
  onRefreshChange: (source: RefreshSourceId, minutes: number) => void;
  onClose: () => void;
}) {
  const country = getCountry(countryCode);
  const countries = [...MONITORED_COUNTRIES].sort((left, right) =>
    getCountryName(left.code, language).localeCompare(
      getCountryName(right.code, language),
    ),
  );

  return (
    <section
      className="config-panel settings-panel"
      role="dialog"
      aria-modal="true"
      aria-label={translate(language, "settingsTitle")}
    >
      <div className="config-panel-heading">
        <span>
          <Globe2 size={18} />
          <strong>{translate(language, "settingsTitle")}</strong>
        </span>
        <button onClick={onClose} aria-label={translate(language, "closeSettings")}>
          <X size={17} />
        </button>
      </div>

      <div className="config-panel-body">
        <label className="config-field">
          <span>{translate(language, "monitoredCountry")}</span>
          <select
            value={countryCode}
            onChange={(event) =>
              onCountryChange(event.target.value as CountryCode)
            }
          >
            {countries.map((candidate) => (
              <option value={candidate.code} key={candidate.code}>
                {getCountryName(candidate.code, language)}
              </option>
            ))}
          </select>
          <small>{translate(language, "countryHint")}</small>
        </label>

        <label className="config-field">
          <span>{translate(language, "observationWindow")}</span>
          <select
            value={observationDays}
            onChange={(event) =>
              onObservationDaysChange(
                Number(event.target.value) as DashboardRange,
              )
            }
          >
            {observationRanges.map((range) => (
              <option value={range} key={range}>
                {observationRangeLabel(language, range)}
              </option>
            ))}
          </select>
          <small>{translate(language, "observationWindowHint")}</small>
        </label>

        <label className="config-field">
          <span>{translate(language, "language")}</span>
          <select
            value={language}
            onChange={(event) =>
              onLanguageChange(event.target.value as AppLanguage)
            }
          >
            {(Object.keys(LANGUAGE_LABELS) as AppLanguage[]).map((code) => (
              <option value={code} key={code}>
                {LANGUAGE_LABELS[code]}
              </option>
            ))}
          </select>
        </label>

        <section className="refresh-settings">
          <div className="refresh-settings-heading">
            <strong>{translate(language, "refreshRates")}</strong>
            <small>{translate(language, "refreshExplanation")}</small>
          </div>
          {refreshSources.map((source) => {
            const available = country.coverage[source.coverage];
            return (
              <label
                className={`refresh-source-row ${available ? "" : "is-unavailable"}`}
                key={source.id}
              >
                <span>
                  <i className={available ? "is-ready" : ""} />
                  <span>
                    <strong>{source.label}</strong>
                    <small>
                      {translate(
                        language,
                        available
                          ? "coverageAvailable"
                          : "coverageUnavailable",
                      )}
                    </small>
                  </span>
                </span>
                <select
                  value={available ? refreshPreferences[source.id] : 0}
                  disabled={!available}
                  onChange={(event) =>
                    onRefreshChange(source.id, Number(event.target.value))
                  }
                >
                  {(source.id === "adsb-aircraft"
                    ? aircraftRefreshOptions
                    : refreshOptions
                  ).map((minutes) => (
                    <option value={minutes} key={minutes}>
                      {refreshLabel(language, minutes)}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
          <p className="refresh-notification-note">
            <Bell size={14} />
            {translate(language, "nasaNotifications")}
          </p>
        </section>
      </div>
    </section>
  );
}

const sourceGuides = [
  {
    id: "sentinel",
    title: "Sentinel-2 + Google Earth Engine",
    description: "sourceSentinelDescription",
    access: "requiresKey",
    env: "EARTH_ENGINE_SERVICE_ACCOUNT_FILE · EARTHENGINE_PROJECT",
    href: "https://developers.google.com/earth-engine/guides/service_account",
    Icon: Satellite,
  },
  {
    id: "firms",
    title: "NASA FIRMS",
    description: "sourceFirmsDescription",
    access: "requiresKey",
    env: "NASA_FIRMS_MAP_KEY",
    href: "https://firms.modaps.eosdis.nasa.gov/api/",
    Icon: Flame,
  },
  {
    id: "gibs",
    title: "NASA EOSDIS GIBS",
    description: "sourceGibsDescription",
    access: "publicAccess",
    href: "https://www.earthdata.nasa.gov/data/tools/worldview",
    Icon: Satellite,
  },
  {
    id: "meteosat",
    title: "Meteosat · EUMETSAT LSA SAF",
    description: "sourceMeteosatDescription",
    access: "publicAccess",
    href: "https://lsa-saf.eumetsat.int/en/data/map-service/",
    Icon: CloudSun,
  },
  {
    id: "effis",
    title: "Copernicus EFFIS",
    description: "sourceEffisDescription",
    access: "publicAccess",
    href: "https://forest-fire.emergency.copernicus.eu/",
    Icon: Flame,
  },
  {
    id: "pyro",
    title: "Pyro-SDIS",
    description: "sourcePyroDescription",
    access: "publicAccess",
    href: "https://huggingface.co/datasets/pyronear/pyro-sdis",
    Icon: Database,
  },
  {
    id: "cnes",
    title: "CNES JUFEO",
    description: "sourceCnesDescription",
    access: "restrictedAccess",
    href: "https://geodes.cnes.fr/projects/jufeo/",
    Icon: Satellite,
  },
  {
    id: "prodalis",
    title: "PRODALIS · SDIS 40",
    description: "sourceProdalisDescription",
    access: "restrictedAccess",
    href: "https://www.sdis40.fr/",
    Icon: Database,
  },
  {
    id: "adsb",
    title: "Trafic aérien · adsb.lol",
    description: "sourceAdsbDescription",
    access: "publicAccess",
    href: "https://api.adsb.lol/",
    Icon: Plane,
  },
  {
    id: "wind",
    title: "Vent à 10 m · Open-Meteo",
    description: "sourceWindDescription",
    access: "publicAccess",
    href: "https://open-meteo.com/en/docs",
    Icon: CloudSun,
  },
  {
    id: "boundaries",
    title: "geoBoundaries",
    description: "sourceBoundariesDescription",
    access: "publicAccess",
    href: "https://www.geoboundaries.org/",
    Icon: Globe2,
  },
] as const;

export function HowToPanel({
  language,
  onClose,
}: {
  language: AppLanguage;
  onClose: () => void;
}) {
  return (
    <section
      className="config-panel howto-panel"
      role="dialog"
      aria-modal="true"
      aria-label={translate(language, "howToTitle")}
    >
      <div className="config-panel-heading">
        <span>
          <ShieldAlert size={18} />
          <strong>{translate(language, "howToTitle")}</strong>
        </span>
        <button onClick={onClose} aria-label={translate(language, "closeHowTo")}>
          <X size={17} />
        </button>
      </div>
      <div className="config-panel-body howto-body">
        <p>{translate(language, "howToIntro")}</p>
        <div className="howto-warning">
          <ShieldAlert size={17} />
          <span>{translate(language, "emergencyWarning")}</span>
        </div>
        <div className="source-guide-list">
          {sourceGuides.map((source) => (
            <article className="source-guide-row" key={source.id}>
              <source.Icon size={18} />
              <span>
                <strong>{source.title}</strong>
                <p>
                  {translate(
                    language,
                    source.description,
                  )}
                </p>
                {"env" in source ? <code>{source.env}</code> : null}
              </span>
              <a
                href={source.href}
                target="_blank"
                rel="noreferrer"
                aria-label={`${translate(language, "documentation")} · ${source.title}`}
              >
                <span>{translate(language, source.access)}</span>
                <ExternalLink size={14} />
              </a>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
