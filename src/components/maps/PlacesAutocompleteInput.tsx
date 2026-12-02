"use client";

import { useEffect, useRef, useState } from "react";
import { reportGoogleMapsFailure, useGoogleMaps } from "./useGoogleMaps";
import { googleMapsAuthorizationMessage } from "./googleMapsFailure";
import styles from "./LocationPickerMap.module.css";

export interface PlaceSelectionResult {
  name: string;
  formattedAddress: string;
  addressLine1: string;
  city: string;
  stateProvince: string | null;
  postalCode: string | null;
  countryCode: string | null;
  latitude: number | null;
  longitude: number | null;
}

interface PlacesAutocompleteInputProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  onPlaceSelect: (place: PlaceSelectionResult) => void;
  placeholder?: string;
}

function toStoreLocation(place: google.maps.places.PlaceResult): PlaceSelectionResult {
  const component = (type: string) =>
    place.address_components?.find(({ types }) => types.includes(type));
  const addressLine1 =
    [component("street_number")?.long_name, component("route")?.long_name]
      .filter(Boolean)
      .join(" ") ||
    place.name ||
    "";
  const country = component("country")?.short_name.toUpperCase();
  const location = place.geometry?.location;
  return {
    name: place.name || addressLine1,
    formattedAddress: place.formatted_address || addressLine1,
    addressLine1,
    city:
      component("locality")?.long_name ||
      component("postal_town")?.long_name ||
      component("sublocality_level_1")?.long_name ||
      "",
    stateProvince: component("administrative_area_level_1")?.short_name || null,
    postalCode: component("postal_code")?.long_name || null,
    countryCode: country && /^[A-Z]{2}$/.test(country) ? country : null,
    latitude: location ? Number(location.lat().toFixed(6)) : null,
    longitude: location ? Number(location.lng().toFixed(6)) : null,
  };
}

const searchUnavailable = "Address search is unavailable. Enter the address below.";

export function PlacesAutocompleteInput({
  id,
  value,
  onChange,
  onPlaceSelect,
  placeholder,
}: PlacesAutocompleteInputProps) {
  const { google, status } = useGoogleMaps();
  const [query, setQuery] = useState("");
  const [predictions, setPredictions] = useState<
    google.maps.places.AutocompletePrediction[]
  >([]);
  const [searchMessage, setSearchMessage] = useState("");
  const token = useRef<google.maps.places.AutocompleteSessionToken>(null);
  const attribution = useRef<HTMLDivElement>(null);
  const editVersion = useRef(0);

  useEffect(() => {
    if (!google || query.trim().length < 3) return;
    let cancelled = false;
    const handleError = (error: unknown) => {
      if (cancelled) return;
      if (googleMapsAuthorizationMessage(error)) {
        reportGoogleMapsFailure(error);
      } else {
        setSearchMessage(searchUnavailable);
      }
    };
    const timeout = window.setTimeout(() => {
      try {
        token.current ??= new google.maps.places.AutocompleteSessionToken();
        // The legacy widget hides REQUEST_DENIED. The service reports its status directly.
        const result = new google.maps.places.AutocompleteService().getPlacePredictions(
          { input: query, region: "in", sessionToken: token.current },
          (matches, result) => {
            if (cancelled) return;
            if (result === "OK") {
              setPredictions(matches ?? []);
            } else if (result === "ZERO_RESULTS") {
              setSearchMessage("No addresses found.");
            } else {
              handleError(result);
            }
          }
        );
        // Some loader releases also return a promise when a callback is supplied.
        void result?.catch((error: unknown) => {
          if (googleMapsAuthorizationMessage(error)) handleError(error);
        });
      } catch (error) {
        handleError(error);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [google, query]);

  function selectPlace(prediction: google.maps.places.AutocompletePrediction) {
    if (!google || !attribution.current) return;
    const requestVersion = ++editVersion.current;
    setQuery("");
    setPredictions([]);
    setSearchMessage("Loading address…");
    const sessionToken = token.current ?? undefined;
    token.current = null;
    try {
      new google.maps.places.PlacesService(attribution.current).getDetails(
        {
          placeId: prediction.place_id,
          fields: ["address_components", "geometry", "name", "formatted_address"],
          sessionToken,
        },
        (place, result) => {
          if (requestVersion !== editVersion.current) return;
          if (googleMapsAuthorizationMessage(result)) reportGoogleMapsFailure(result);
          if (!place || result !== "OK") {
            setSearchMessage("Address details are unavailable. Enter the address below.");
            return;
          }
          setSearchMessage("");
          onPlaceSelect(toStoreLocation(place));
        }
      );
    } catch (error) {
      reportGoogleMapsFailure(error);
    }
  }

  if (!google) {
    return (
      <p className="card-meta" role="status">
        {status === "loading"
          ? "Loading address search…"
          : "Enter the street address and city below."}
      </p>
    );
  }

  return (
    <div>
      <label htmlFor={id} className={styles.searchLabel}>
        Search address (optional)
      </label>
      <input
        id={id}
        className={styles.searchInput}
        type="text"
        value={value}
        onChange={(event) => {
          editVersion.current++;
          onChange(event.target.value);
          setQuery(event.target.value);
          setPredictions([]);
          setSearchMessage("");
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            setQuery("");
            setPredictions([]);
            setSearchMessage("");
          }
          if (event.key === "Enter") event.preventDefault();
        }}
        placeholder={placeholder}
        autoComplete="off"
      />
      {predictions.length > 0 ? (
        <ul aria-label="Address suggestions" className={styles.suggestions}>
          {predictions.map((prediction) => (
            <li key={prediction.place_id}>
              <button type="button" onClick={() => selectPlace(prediction)}>
                {prediction.description}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {searchMessage ? (
        <p className="card-meta" role="status">
          {searchMessage}
        </p>
      ) : null}
      <div ref={attribution} />
    </div>
  );
}

export function OptionalGooglePlaces(props: PlacesAutocompleteInputProps) {
  const [opened, setOpened] = useState(false);
  return (
    <details onToggle={(event) => setOpened(event.currentTarget.open)}>
      <summary>Optional Google address search</summary>
      {opened ? <PlacesAutocompleteInput {...props} /> : null}
    </details>
  );
}
