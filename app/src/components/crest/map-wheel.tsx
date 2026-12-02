import { useEffect } from "react";
import { useMap } from "react-leaflet";

/**
 * Mouse-wheel over a map scrolls the page until the map is clicked or focused (field test 2026-12-01: scrolling the
 * Record and Flood steps zoomed every map the pointer crossed). After a click or keyboard focus the wheel zooms the
 * map, until the pointer leaves it or it loses focus. Put inside a MapContainer.
 */
export function WheelAfterClick() {
  const map = useMap();
  useEffect(() => {
    map.scrollWheelZoom.disable();
    const on = () => map.scrollWheelZoom.enable();
    const off = () => map.scrollWheelZoom.disable();
    map.on("click", on);
    map.on("focus", on);
    map.on("blur", off);
    map.on("mouseout", off);
    return () => {
      map.off("click", on);
      map.off("focus", on);
      map.off("blur", off);
      map.off("mouseout", off);
    };
  }, [map]);
  return null;
}
