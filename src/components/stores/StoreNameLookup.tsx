"use client";

import { useEffect, useState } from "react";
import type { StoreLocation } from "@/modules/stores/location";
import styles from "../maps/LocationPickerMap.module.css";

const emptyResults: StoreLocation[] = [];

export async function requestStoreLocations(
  orgId: string,
  input: object,
  signal: AbortSignal
) {
  const response = await fetch(`/api/orgs/${orgId}/stores/location`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
    signal,
  });
  const payload = await response.json();
  if (!response.ok)
    throw new Error(payload.error?.message || "Location lookup is unavailable.");
  return payload.data as StoreLocation[];
}

export function useStoreNameLookup(orgId: string, city: string, countryCode: string) {
  const [query, setQuery] = useState("");
  const [locality, setLocality] = useState("");
  const [finished, setFinished] = useState<{
    key: string;
    results: StoreLocation[];
    message: string;
  }>();
  const name = query.trim();
  const cleanCity = city.trim();
  const country = countryCode.trim().toUpperCase();
  const area = locality.trim();
  const eligible = name.length >= 3 && /^[A-Z]{2}$/.test(country);
  const key = JSON.stringify([orgId, name, cleanCity, country, area]);

  useEffect(() => {
    if (!eligible) return;
    const request = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const results = await requestStoreLocations(
          orgId,
          {
            action: "search",
            name,
            city: cleanCity,
            countryCode: country,
            locality: area,
          },
          request.signal
        );
        if (!request.signal.aborted) {
          setFinished({
            key,
            results,
            message: results.length
              ? ""
              : "No matching outlets found. Try adding a city or locality, check the spelling, or enter the address manually.",
          });
        }
      } catch (error) {
        if (!request.signal.aborted) {
          setFinished({
            key,
            results: emptyResults,
            message:
              error instanceof Error ? error.message : "Location lookup is unavailable.",
          });
        }
      }
    }, 600);
    return () => {
      window.clearTimeout(timer);
      request.abort();
    };
  }, [orgId, name, cleanCity, country, area, eligible, key]);

  const settled = eligible && finished?.key === key ? finished : undefined;
  return {
    setQuery,
    locality,
    setLocality,
    results: settled?.results ?? emptyResults,
    message: settled?.message ?? (eligible ? "Searching for outlets…" : ""),
  };
}

export function StoreNameLookup({
  id,
  name,
  setName,
  lookup,
  select,
  disabled,
}: {
  id: string;
  name: string;
  setName: (name: string) => void;
  lookup: ReturnType<typeof useStoreNameLookup>;
  select: (place: StoreLocation) => void;
  disabled?: boolean;
}) {
  return (
    <div>
      <label className={styles.searchLabel} htmlFor={id}>
        Store name *
      </label>
      <input
        id={id}
        className={styles.searchInput}
        type="text"
        required
        maxLength={160}
        disabled={disabled}
        value={name}
        autoComplete="off"
        aria-describedby={disabled ? undefined : id + "-hint"}
        placeholder="e.g. Van Heusen"
        onChange={(event) => {
          setName(event.target.value);
          lookup.setQuery(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") lookup.setQuery("");
        }}
      />
      {disabled ? null : (
        <>
          <p id={id + "-hint"} className={styles.lookupHint}>
            Type at least three letters to find outlets. Add a city or locality to narrow the
            search.
          </p>
          {lookup.message ? (
            <p className={styles.lookupHint} role="status">
              {lookup.message}
            </p>
          ) : null}
          {lookup.results.length ? (
            <ul className={styles.suggestions} aria-label="Matching retail outlets">
              {lookup.results.map((place) => (
                <li key={place.id}>
                  <button type="button" onClick={() => select(place)}>
                    <strong>{place.name}</strong>
                    <span>
                      {place.formatted ||
                        [place.address, place.city, place.state]
                          .filter(Boolean)
                          .join(", ")}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <label className={styles.searchLabel} htmlFor={id + "-locality"}>
            Search locality (optional)
          </label>
          <input
            className={styles.searchInput}
            id={id + "-locality"}
            type="text"
            maxLength={100}
            placeholder="e.g. Andheri West"
            value={lookup.locality}
            onChange={(event) => {
              lookup.setLocality(event.target.value);
              lookup.setQuery(name);
            }}
          />
          <p className={styles.lookupHint}>
            Place search by <a href="https://www.geoapify.com/">Geoapify</a> ·{" "}
            <a href="https://www.openstreetmap.org/copyright">
              © OpenStreetMap contributors
            </a>
          </p>
        </>
      )}
    </div>
  );
}
