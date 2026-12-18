"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpRight, LocateFixed, MapPin, RefreshCw, X } from "lucide-react";
import type { LayerGroup, Map as LeafletMap, TileLayer } from "leaflet";
import {
  createPlaceLookup,
  mapLabelLayout,
  destinationView,
  knownTripPoints,
  mapPlacesForDay,
  parseRememberedPlaces,
  placeKey,
  tripCityPoints,
  type MapSearchResult,
} from "@/lib/atlas-map";
import type { Trip } from "@/lib/model";
import { useAccountStorage } from "./account-storage";
import "leaflet/dist/leaflet.css";
import "./atlas-map.css";

const WORLD_VIEW = { center: [20, 0] as [number, number], zoom: 2 };

type Runtime = {
  leaflet: typeof import("leaflet");
  map: LeafletMap;
  points: LayerGroup;
  tiles: TileLayer;
};

export function AtlasMap({
  trip,
  date,
  onSelectEvent,
}: {
  trip: Trip;
  date: string;
  onSelectEvent?: (eventId: string) => void;
}) {
  const canvas = useRef<HTMLDivElement>(null);
  const runtime = useRef<Runtime | null>(null);
  const searchController = useRef<AbortController | null>(null);
  const destination = useRef<ReturnType<typeof destinationView>>(null);
  const [lookup] = useState(() =>
    createPlaceLookup({
      endpoint: process.env.NEXT_PUBLIC_ATLAS_GEOCODER_URL,
    }),
  );
  const [ready, setReady] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [cityAttempt, setCityAttempt] = useState(0);
  const [mapError, setMapError] = useState("");
  const [cityError, setCityError] = useState("");
  const [tileError, setTileError] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [search, setSearch] = useState<{
    key: string;
    busy: boolean;
    attempted: boolean;
    error: string;
    candidates: Map<string, MapSearchResult[]>;
  }>({
    key: "",
    busy: false,
    attempted: false,
    error: "",
    candidates: new Map(),
  });
  const { loadRememberedPlaces, rememberPlace } = useAccountStorage();
  const [chosen, setChosen] = useState(
    () => new Map<string, MapSearchResult>(),
  );
  // Points confirmed earlier show up at once, without a new address search.
  useEffect(() => {
    let active = true;
    loadRememberedPlaces()
      .then((stored) => {
        if (!active) return;
        const remembered = parseRememberedPlaces(stored);
        setChosen((current) => new Map([...remembered, ...current]));
      })
      .catch(() => {
        /* The map still works; places can be searched again. */
      });
    return () => {
      active = false;
    };
  }, [loadRememberedPlaces]);
  /** Show a point; remember it for later only when the user picked it. */
  function choose(query: string, place: MapSearchResult, remember: boolean) {
    const key = placeKey(query);
    setChosen((previous) => new Map(previous).set(key, place));
    if (remember)
      void rememberPlace(key, place).catch(() => {
        /* Kept for this session only. */
      });
  }
  const selection = useMemo(() => mapPlacesForDay(trip, date), [trip, date]);
  const key = JSON.stringify([
    trip.id,
    date,
    selection.places.map((place) => place.query),
  ]);
  const currentSearch = search.key === key ? search : null;
  const located = useMemo(
    () =>
      selection.places.flatMap((place, index) => {
        const coordinate =
          place.coordinate ?? chosen.get(placeKey(place.query));
        return coordinate
          ? [{ ...place, ...coordinate, number: index + 1 }]
          : [];
      }),
    [selection.places, chosen],
  );
  const locateRef = useRef(located);
  locateRef.current = located;
  const onSelectRef = useRef(onSelectEvent);
  onSelectRef.current = onSelectEvent;
  const showFallbackRef = useRef(showFallback);
  showFallbackRef.current = showFallback;
  const eventsRef = useRef(trip.events);
  eventsRef.current = trip.events;

  useEffect(() => {
    let stopped = false;
    let instance: Runtime | null = null;
    let mountedMap: LeafletMap | null = null;
    let observer: ResizeObserver | undefined;
    let tileTimer: ReturnType<typeof setTimeout> | undefined;
    setMapError("");
    setReady(false);
    void import("leaflet")
      .then((leaflet) => {
        if (stopped || !canvas.current) return;
        const map = leaflet.map(canvas.current, {
          center: WORLD_VIEW.center,
          zoom: WORLD_VIEW.zoom,
          zoomControl: false,
          attributionControl: false,
          scrollWheelZoom: false,
          preferCanvas: false,
        });
        mountedMap = map;
        leaflet.control
          .zoom({
            position: "topleft",
            zoomInTitle: "Приблизить карту",
            zoomOutTitle: "Отдалить карту",
          })
          .addTo(map);
        const tiles = leaflet
          .tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
            maxZoom: 19,
            keepBuffer: 1,
            updateWhenIdle: true,
          })
          .addTo(map);
        tiles.on("tileerror", () => {
          if (!stopped) setTileError(true);
        });
        tiles.once("tileload", () => {
          if (tileTimer) clearTimeout(tileTimer);
        });
        tileTimer = setTimeout(() => {
          if (!stopped) setTileError(true);
        }, 12000);
        instance = {
          leaflet,
          map,
          points: leaflet.layerGroup().addTo(map),
          tiles,
        };
        runtime.current = instance;
        if (typeof ResizeObserver !== "undefined") {
          observer = new ResizeObserver(() =>
            map.invalidateSize({ animate: false }),
          );
          observer.observe(canvas.current);
        }
        setReady(true);
      })
      .catch(() => {
        mountedMap?.remove();
        mountedMap = null;
        if (!stopped)
          setMapError("Не удалось открыть карту. Попробуйте ещё раз.");
      });
    return () => {
      stopped = true;
      if (tileTimer) clearTimeout(tileTimer);
      observer?.disconnect();
      mountedMap?.remove();
      if (runtime.current === instance) runtime.current = null;
    };
  }, [loadAttempt]);

  useEffect(() => {
    if (!ready) return;
    const controller = new AbortController();
    destination.current = null;
    setCityError("");
    // Only the destination's public place name is sent automatically, never a document.
    void lookup
      .search(trip.destination, controller.signal)
      .then((results) => {
        if (controller.signal.aborted) return;
        destination.current = destinationView(results);
        if (!results.length)
          setCityError(
            "Направление не найдено на карте. Места можно найти по адресам.",
          );
        if (!locateRef.current.length) showFallbackRef.current();
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted)
          setCityError(
            error instanceof Error
              ? error.message
              : "Не удалось найти направление на карте.",
          );
      });
    return () => controller.abort();
  }, [ready, lookup, trip.id, trip.destination, cityAttempt]);

  useEffect(() => {
    searchController.current?.abort();
    setPanelOpen(false);
    return () => searchController.current?.abort();
  }, [key]);

  useEffect(() => {
    const current = runtime.current;
    if (!ready || !current) return;
    current.points.clearLayers();
    const latlngs: [number, number][] = located.map((place) => [
      place.lat,
      place.lon,
    ]);
    const labels: {
      node: HTMLDivElement;
      coordinate: [number, number];
      label: HTMLSpanElement;
    }[] = [];
    if (latlngs.length > 1)
      current.leaflet
        .polyline(latlngs, {
          color: "#f45a24",
          weight: 4,
          opacity: 0.95,
          dashArray: "7 9",
        })
        .addTo(current.points);
    for (const place of located) {
      const iconNode = document.createElement("div");
      iconNode.className = "atlas-map-pin";
      const number = document.createElement("span");
      number.className = "atlas-map-pin-number";
      number.textContent = String(place.number);
      const label = document.createElement("span");
      label.className = "atlas-map-pin-label";
      label.textContent = place.title;
      iconNode.append(number, label);
      labels.push({
        node: iconNode,
        coordinate: [place.lat, place.lon],
        label,
      });
      const icon = current.leaflet.divIcon({
        className: "atlas-map-leaflet-icon",
        html: iconNode,
        iconSize: [44, 44],
        iconAnchor: [22, 22],
      });
      const marker = current.leaflet
        .marker([place.lat, place.lon], {
          icon,
          title: `${place.number}. ${place.title}`,
          alt: `${place.number}. ${place.title}`,
          keyboard: true,
        })
        .addTo(current.points);
      const tooltip = document.createElement("span");
      tooltip.textContent = place.query;
      marker.bindTooltip(tooltip, { direction: "top" });
      if (place.eventIds.length > 1) {
        // Several events share this address: let the user pick one.
        const list = document.createElement("div");
        list.className = "atlas-map-popup";
        const heading = document.createElement("strong");
        heading.textContent = `Событий по адресу: ${place.eventIds.length}`;
        list.append(heading);
        for (const id of place.eventIds) {
          const item = eventsRef.current.find((event) => event.id === id);
          if (!item) continue;
          const choice = document.createElement("button");
          choice.type = "button";
          choice.textContent = `${item.time} · ${item.title}`;
          choice.addEventListener("click", () => {
            marker.closePopup();
            onSelectRef.current?.(id);
          });
          list.append(choice);
        }
        marker.bindPopup(list, { closeButton: true, maxWidth: 260 });
      } else marker.on("click", () => onSelectRef.current?.(place.eventIds[0]));
    }
    if (latlngs.length > 1)
      current.map.fitBounds(latlngs, {
        padding: [70, 70],
        maxZoom: 15,
        animate: false,
      });
    else if (latlngs.length === 1)
      current.map.setView(latlngs[0], 15, { animate: false });
    else showFallbackRef.current();
    const positionLabels = () => {
      const width = current.map.getSize().x;
      if (width <= 0) return;
      for (const item of labels) {
        const anchor = current.map.latLngToContainerPoint(item.coordinate);
        const preferred = Math.min(225, 66 + item.label.scrollWidth);
        const layout = mapLabelLayout(anchor.x, width, preferred);
        item.node.classList.toggle(
          "atlas-map-pin-left",
          layout.side === "left",
        );
        item.node.style.maxWidth = `${layout.maxWidth}px`;
      }
    };
    positionLabels();
    current.map.on("moveend zoomend resize", positionLabels);
    return () => {
      current.map.off("moveend zoomend resize", positionLabels);
    };
  }, [ready, located]);

  async function findPlaces() {
    searchController.current?.abort();
    const controller = new AbortController();
    searchController.current = controller;
    const candidates = new Map<string, MapSearchResult[]>();
    setSearch({ key, busy: true, attempted: true, error: "", candidates });
    try {
      for (const place of selection.places) {
        if (place.coordinate || chosen.has(placeKey(place.query))) continue;
        const results = await lookup.search(place.query, controller.signal);
        if (controller.signal.aborted) return;
        candidates.set(place.query, results);
        if (results.length === 1) choose(place.query, results[0], false);
        setSearch({
          key,
          busy: true,
          attempted: true,
          error: "",
          candidates: new Map(candidates),
        });
      }
      if (controller.signal.aborted) return;
      setSearch({
        key,
        busy: false,
        attempted: true,
        error: "",
        candidates: new Map(candidates),
      });
      const found = [...candidates.values()];
      if (found.length && found.every((results) => results.length === 1))
        setPanelOpen(false);
    } catch (error: unknown) {
      if (!controller.signal.aborted)
        setSearch({
          key,
          busy: false,
          attempted: true,
          error:
            error instanceof Error
              ? error.message
              : "Не удалось найти места. Попробуйте позже.",
          candidates: new Map(candidates),
        });
    }
  }

  function fitPlaces() {
    const current = runtime.current;
    if (!current) return;
    const points: [number, number][] = located.map((place) => [
      place.lat,
      place.lon,
    ]);
    if (points.length > 1)
      current.map.fitBounds(points, {
        padding: [70, 70],
        maxZoom: 15,
        animate: false,
      });
    else if (points.length)
      current.map.setView(points[0], 15, { animate: false });
    else showFallback();
  }

  /**
   * No point for this day yet: the cities the day names, points found for other days,
   * the cities of the whole trip, the destination area, then the world.
   */
  function showFallback() {
    const map = runtime.current?.map;
    if (!map) return;
    const frame = (points: [number, number][], zoom: number) => {
      if (points.length > 1)
        map.fitBounds(points, {
          padding: [50, 50],
          maxZoom: zoom,
          animate: false,
        });
      else map.setView(points[0], zoom, { animate: false });
    };
    const dayCities = tripCityPoints(trip, date);
    const known = knownTripPoints(trip, chosen);
    const tripCities = tripCityPoints(trip);
    if (dayCities.length) frame(dayCities, 10);
    else if (known.length) frame(known, 12);
    else if (tripCities.length) frame(tripCities, 10);
    else if (destination.current)
      map.setView(destination.current.center, destination.current.zoom, {
        animate: false,
      });
    else map.setView(WORLD_VIEW.center, WORLD_VIEW.zoom, { animate: false });
  }

  const unresolved = selection.places.length - located.length;
  return (
    <section className="atlas-map" aria-label="Карта поездки">
      <div
        className="atlas-map-canvas"
        ref={canvas}
        aria-label={`Интерактивная карта: ${trip.destination}`}
      />
      {!ready && !mapError ? (
        <p className="atlas-map-loading" role="status">
          Открываем карту…
        </p>
      ) : null}
      <div className="atlas-map-tools">
        <button
          type="button"
          className="atlas-map-place-button"
          onClick={() => setPanelOpen((value) => !value)}
          aria-expanded={panelOpen}
          aria-controls="atlas-map-places"
        >
          <MapPin size={18} /> Места дня
        </button>
        <button
          type="button"
          className="atlas-map-fit"
          onClick={fitPlaces}
          disabled={!ready}
          aria-label="Показать все точки"
          title="Показать все точки"
        >
          <LocateFixed size={20} />
        </button>
      </div>
      {panelOpen ? (
        <div className="atlas-map-places" id="atlas-map-places">
          <div className="atlas-map-places-heading">
            <strong>Места дня</strong>
            <button
              type="button"
              aria-label="Закрыть места карты"
              onClick={() => setPanelOpen(false)}
            >
              <X size={18} />
            </button>
          </div>
          {selection.places.length ? (
            <>
              <p>
                Чтобы найти места на карте, отправим в службу поиска только эти
                адреса. Имена, брони и документы не передаются.
              </p>
              <ul>
                {selection.places.map((place) => {
                  const options = currentSearch?.candidates.get(place.query);
                  const resolved =
                    place.coordinate || chosen.has(placeKey(place.query));
                  return (
                    <li key={place.query}>
                      <strong>{place.title}</strong>
                      <span>{place.query}</span>
                      {resolved ? (
                        <small>На карте</small>
                      ) : options?.length === 0 ? (
                        <small>Адрес не найден</small>
                      ) : null}
                      {!resolved && options && options.length > 1 ? (
                        <div className="atlas-map-choices">
                          <small>Выберите нужное место:</small>
                          {options.map((option) => (
                            <button
                              type="button"
                              key={`${option.lat}:${option.lon}`}
                              onClick={() => choose(place.query, option, true)}
                            >
                              {option.label}
                            </button>
                          ))}
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              {selection.omitted ? (
                <p>
                  Показаны первые 12 адресов дня. Осталось: {selection.omitted}.
                </p>
              ) : null}
              {currentSearch?.error ? (
                <p role="alert">{currentSearch.error}</p>
              ) : null}
              {currentSearch?.attempted && !currentSearch.busy ? (
                <p role="status">
                  На карте: {located.length}.{" "}
                  {unresolved ? `Не определено: ${unresolved}.` : ""}
                </p>
              ) : null}
              <button
                type="button"
                className="atlas-map-search"
                disabled={currentSearch?.busy || !ready}
                onClick={() => void findPlaces()}
              >
                {currentSearch?.busy
                  ? "Ищем места…"
                  : currentSearch?.attempted
                    ? "Повторить поиск"
                    : "Показать на карте"}
              </button>
            </>
          ) : (
            <p>
              Добавьте адрес отеля, переезда или места в событие. Адрес
              аэропорта вылета смотрите в билетах.
            </p>
          )}
          {located.length > 1 ? (
            <p className="atlas-map-route-hint">
              Линия соединяет места, не маршрут по дорогам.
            </p>
          ) : null}
        </div>
      ) : null}
      {mapError || cityError || tileError ? (
        <div className="atlas-map-notice" role="status">
          <span>
            {mapError ||
              (tileError
                ? "Часть карты не загрузилась. План поездки остаётся доступен."
                : cityError)}
          </span>
          <button
            type="button"
            onClick={() => {
              if (mapError) setLoadAttempt((value) => value + 1);
              else if (tileError) {
                setTileError(false);
                runtime.current?.tiles.redraw();
              } else setCityAttempt((value) => value + 1);
            }}
          >
            <RefreshCw size={14} /> Повторить
          </button>
          <a
            href={`https://www.openstreetmap.org/search?query=${encodeURIComponent(trip.destination)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Открыть карту <ArrowUpRight size={14} />
          </a>
        </div>
      ) : null}
      <div className="atlas-map-credit">
        {located.length > 1 ? (
          <span className="atlas-map-line-disclaimer">
            Линия соединяет места, не маршрут по дорогам.
          </span>
        ) : null}
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noopener noreferrer"
        >
          © OpenStreetMap
        </a>
        <span> · </span>
        <a
          href="https://photon.komoot.io/"
          target="_blank"
          rel="noopener noreferrer"
        >
          Поиск Photon
        </a>
      </div>
    </section>
  );
}
