"use client";
import { useEffect, useRef, useState } from "react";
import type { LayerGroup, Map as LeafletMap } from "leaflet";
import {
  groupPoints,
  STALE_PLACE_MS,
  type PersonPlace,
  type SharedPlace,
} from "@/lib/room-locations";
import { initials } from "./atlas-chrome";
import "leaflet/dist/leaflet.css";

export type LocatedPerson = PersonPlace & { place: SharedPlace };

/** Closer markers would cover each other: friends are often together. */
const MARKER_GAP_PX = 40;
const NEAR_ZOOM = 15;

interface Runtime {
  leaflet: typeof import("leaflet");
  map: LeafletMap;
  layer: LayerGroup;
  /** What the layer shows, not to replace the same markers. */
  drawn: { key: string };
}

function markerNode(people: LocatedPerson[], me: string, now: number) {
  const node = document.createElement("span");
  const own = people.some((person) => person.userId === me);
  const stale = people.every(
    ({ place }) => now - place.measuredAt > STALE_PLACE_MS,
  );
  node.className = `where-pin${own ? " own" : ""}${stale ? " stale" : ""}`;
  node.textContent =
    people.length > 1 ? String(people.length) : initials(people[0].name);
  return node;
}

/** Where the people are. `focus` moves the map to one of them. */
export function PeopleMap({
  people,
  me,
  now,
  focus,
}: {
  people: LocatedPerson[];
  me: string;
  now: number;
  /** A new object each time somebody is picked, also the same person again. */
  focus?: { userId: string };
}) {
  const canvas = useRef<HTMLDivElement>(null);
  const [runtime, setRuntime] = useState<Runtime>();
  const [failed, setFailed] = useState(false);
  const [tilesFailed, setTilesFailed] = useState(false);

  useEffect(() => {
    let stopped = false;
    let map: LeafletMap | undefined;
    let observer: ResizeObserver | undefined;
    let tiles = { loaded: 0, failed: 0 };
    import("leaflet")
      .then((leaflet) => {
        if (stopped || !canvas.current) return;
        const created = leaflet.map(canvas.current, {
          center: [20, 0],
          zoom: 2,
          attributionControl: false,
          zoomControl: false,
          scrollWheelZoom: false,
        });
        map = created;
        leaflet.control
          .zoom({ zoomInTitle: "Приблизить", zoomOutTitle: "Отдалить" })
          .addTo(created);
        leaflet
          .tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
            maxZoom: 19,
            keepBuffer: 1,
            updateWhenIdle: true,
          })
          .on("loading", () => {
            tiles = { loaded: 0, failed: 0 };
          })
          .on("tileload", () => {
            tiles.loaded++;
          })
          .on("tileerror", () => {
            tiles.failed++;
          })
          .on("load", () => {
            if (!stopped) setTilesFailed(tiles.failed > 0 && !tiles.loaded);
          })
          .addTo(created);
        observer = new ResizeObserver(() =>
          created.invalidateSize({ animate: false }),
        );
        observer.observe(canvas.current);
        setRuntime({
          leaflet,
          map: created,
          layer: leaflet.layerGroup().addTo(created),
          drawn: { key: "" },
        });
      })
      .catch(() => {
        if (!stopped) setFailed(true);
      });
    return () => {
      stopped = true;
      observer?.disconnect();
      map?.remove();
      setRuntime(undefined);
    };
  }, []);

  useEffect(() => {
    if (!runtime) return;
    const { leaflet, map, layer, drawn } = runtime;
    const draw = () => {
      const groups = groupPoints(
        people,
        ({ place }) => map.latLngToContainerPoint([place.lat, place.lon]),
        MARKER_GAP_PX,
      );
      const key = JSON.stringify(
        groups.map((group) =>
          group.map(({ userId, name, place }) => [
            userId,
            name,
            place.lat,
            place.lon,
            place.accuracy,
            now - place.measuredAt > STALE_PLACE_MS,
          ]),
        ),
      );
      if (key === drawn.key) return;
      drawn.key = key;
      const focused = canvas.current
        ?.querySelector(".where-pin-icon:focus")
        ?.getAttribute("title");
      layer.clearLayers();
      for (const group of groups) {
        const [{ place }] = group;
        if (group.length === 1)
          leaflet
            .circle([place.lat, place.lon], {
              radius: place.accuracy,
              className: "where-accuracy",
              interactive: false,
            })
            .addTo(layer);
        const names = group.map((person) => person.name).join(", ");
        const label = document.createElement("span");
        label.textContent = names;
        const marker = leaflet
          .marker([place.lat, place.lon], {
            icon: leaflet.divIcon({
              className: "where-pin-icon",
              html: markerNode(group, me, now),
              iconSize: [44, 44],
              iconAnchor: [22, 22],
            }),
            title: names,
            alt: names,
          })
          .bindTooltip(label, { direction: "top", offset: [0, -20] })
          .addTo(layer);
        if (focused === names) marker.getElement()?.focus();
      }
    };
    draw();
    map.on("zoomend", draw);
    return () => {
      map.off("zoomend", draw);
    };
  }, [runtime, people, me, now]);

  // Everybody in view when somebody appears; later the person moves the map.
  const shown = people
    .map((person) => person.userId)
    .sort()
    .join();
  const latest = useRef(people);
  latest.current = people;
  useEffect(() => {
    if (!runtime || !latest.current.length) return;
    runtime.map.fitBounds(
      latest.current.map(({ place }): [number, number] => [
        place.lat,
        place.lon,
      ]),
      { padding: [48, 48], maxZoom: NEAR_ZOOM, animate: false },
    );
  }, [runtime, shown]);
  useEffect(() => {
    const person = latest.current.find((item) => item.userId === focus?.userId);
    if (!runtime || !person) return;
    runtime.map.setView([person.place.lat, person.place.lon], NEAR_ZOOM + 1, {
      animate: false,
    });
    canvas.current?.scrollIntoView({ block: "nearest" });
  }, [runtime, focus]);

  return (
    <div className="where-map">
      <div
        ref={canvas}
        className="where-map-canvas"
        role="region"
        aria-label="Карта: кто где"
      />
      {failed || tilesFailed ? (
        <p className="where-map-notice" role="status">
          Карта не загрузилась. Места ниже можно открыть в картах телефона.
        </p>
      ) : null}
      <a
        className="where-map-credit"
        href="https://www.openstreetmap.org/copyright"
        target="_blank"
        rel="noopener noreferrer"
      >
        © OpenStreetMap
      </a>
    </div>
  );
}
