"""Province verification using the same supplied locator polygons."""

import json
from functools import lru_cache
from pathlib import Path


@lru_cache(maxsize=1)
def province_map():
    path = Path(__file__).resolve().parents[1] / "data" / "branch-provinces.json"
    return {f["properties"]["name:fa"]: f for f in json.loads(path.read_text("utf-8"))["features"]}


def in_ring(lon, lat, ring):
    inside = False
    previous = ring[-1]
    for xi, yi in ring:
        xj, yj = previous
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            inside = not inside
        previous = (xi, yi)
    return inside


def in_province(latitude, longitude, feature):
    geometry = feature["geometry"]
    polygons = (
        geometry["coordinates"] if geometry["type"] == "MultiPolygon" else [geometry["coordinates"]]
    )
    return any(
        in_ring(longitude, latitude, rings[0])
        and not any(in_ring(longitude, latitude, hole) for hole in rings[1:])
        for rings in polygons
    )
