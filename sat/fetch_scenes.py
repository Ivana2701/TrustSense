"""Download and cache real satellite scenes and catalogue trails (no account needed).

  Landsat 8/9 C2 L2 surface temperature  -> out/copernicus/landsat_st_<date>.tif
  Sentinel-2 L2A SWIR composites + dNBR  -> out/copernicus/s2_*.tif, burned area
  Sentinel-3 SLSTR LST catalogue trail   -> out/copernicus/cdse_s3_trace.json
  Copernicus EMS EMSR822 activation      -> out/copernicus/ems_emsr822.json
  TLEs (Sentinel, Landsat, Galileo)      -> out/copernicus/tle.json
  NASA Blue Marble globe texture         -> web/data/img/earth.jpg
"""
import json
import sys

import numpy as np
import rasterio
from PIL import Image
from rasterio.enums import Resampling
from rasterio.warp import transform, transform_bounds
from rasterio.windows import from_bounds

sys.path.insert(0, str(__import__("pathlib").Path(__file__).resolve().parent))
from common import COP, SITE, WEB_IMG, get, now_iso, sha256_bytes, write_provenance

PC = "https://planetarycomputer.microsoft.com/api"
# scene window: covers the simulated park and the Strumyani / Ilindentsi burn area
CENTER = (41.640, 23.265)
HALF_M = 12000
LANDSAT = {"post": "LC08_L2SP_184031_20250727_02_T1", "pre": "LC09_L2SP_184031_20250719_02_T1"}
S2 = {"pre": "S2B_MSIL2A_20250721T092029_R093_T34TFM_20250721T120259", "post": "S2C_MSIL2A_20250726T092051_R093_T34TFM_20250726T125415",
      "post2": "S2A_MSIL2A_20250728T092231_R093_T34TFM_20250728T111018"}
_tokens = {}


def signed(collection, href):
    if collection not in _tokens:
        _tokens[collection] = get(f"{PC}/sas/v1/token/{collection}").json()["token"]
    return f"{href}?{_tokens[collection]}"


def item(collection, item_id):
    return get(f"{PC}/stac/v1/collections/{collection}/items/{item_id}").json()


def read_window(url, res=None):
    """Read the scene window from a cloud-optimised GeoTIFF; returns array, transform, crs."""
    with rasterio.open(url) as ds:
        xs, ys = transform("EPSG:4326", ds.crs, [CENTER[1]], [CENTER[0]])
        b = (xs[0] - HALF_M, ys[0] - HALF_M, xs[0] + HALF_M, ys[0] + HALF_M)
        win = from_bounds(*b, ds.transform)
        px = res or abs(ds.transform.a)
        n = int(round(2 * HALF_M / px))
        arr = ds.read(1, window=win, out_shape=(n, n), resampling=Resampling.bilinear, boundless=True, fill_value=0)
        tr = rasterio.transform.from_bounds(*b, n, n)
        return arr, tr, ds.crs, b


def save_tif(path, arr, tr, crs, prov):
    with rasterio.open(path, "w", driver="GTiff", height=arr.shape[-2], width=arr.shape[-1], count=1 if arr.ndim == 2 else arr.shape[0],
                       dtype=arr.dtype, crs=crs, transform=tr, compress="deflate") as dst:
        dst.write(arr if arr.ndim == 3 else arr[None])
    return write_provenance(path, prov)


STOPS = np.array([[0, 0, 4], [40, 11, 84], [101, 21, 110], [159, 42, 99], [212, 72, 66], [245, 125, 21], [250, 193, 39], [252, 255, 164]], float)


def heat_png(arr, lo, hi, path):
    x = np.clip((arr - lo) / (hi - lo), 0, 1) * (len(STOPS) - 1)
    i = np.minimum(x.astype(int), len(STOPS) - 2)
    f = (x - i)[..., None]
    rgb = STOPS[i] * (1 - f) + STOPS[i + 1] * f
    Image.fromarray(rgb.astype(np.uint8)).save(path)


def landsat():
    out = {}
    for tag, iid in LANDSAT.items():
        it = item("landsat-c2-l2", iid)
        href = it["assets"]["lwir11"]["href"]
        dn, tr, crs, b = read_window(signed("landsat-c2-l2", href))
        kelvin = np.where(dn > 0, dn * 0.00341802 + 149.0, np.nan).astype("float32")  # USGS C2 L2 ST scale/offset
        date = it["properties"]["datetime"][:10].replace("-", "")
        path = COP / f"landsat_st_{date}.tif"
        prov = save_tif(path, kelvin, tr, crs, {
            "service": "USGS/NASA Landsat Collection 2 Level-2", "dataset": "Surface Temperature (ST_B10)", "product_id": iid,
            "via": "Microsoft Planetary Computer STAC (anonymous SAS)", "asset": href, "datetime": it["properties"]["datetime"],
            "platform": it["properties"].get("platform"), "cloud_cover": it["properties"].get("eo:cloud_cover"),
            "window_utm": b, "crs": str(crs), "retrieved_at": now_iso()})
        wgs = transform_bounds(crs, "EPSG:4326", *b)
        out[tag] = dict(prov, path=str(path.relative_to(COP.parent.parent)), bounds_wgs84=wgs,
                        min_c=float(np.nanpercentile(kelvin, 1) - 273.15), max_c=float(np.nanpercentile(kelvin, 99.5) - 273.15))
        print(f"landsat {tag} {iid}: {kelvin.shape} ST {np.nanmin(kelvin)-273.15:.1f}..{np.nanmax(kelvin)-273.15:.1f} C, nan={np.isnan(kelvin).mean():.3f}")
    return out


def s2_bands(iid):
    it = item("sentinel-2-l2a", iid)
    bands = {}
    for bname in ("B12", "B8A", "B04", "B03", "B02"):
        dn, tr, crs, b = read_window(signed("sentinel-2-l2a", it["assets"][bname]["href"]), res=20)
        bands[bname] = np.where(dn > 0, (dn.astype("float32") - 1000) / 10000, np.nan)  # baseline >= 04.00 BOA offset
    scl, *_ = read_window(signed("sentinel-2-l2a", it["assets"]["SCL"]["href"]), res=20)
    return it, bands, scl, tr, crs, b


def stretch(x, lo, hi):
    return (np.clip((np.nan_to_num(x) - lo) / (hi - lo), 0, 1) * 255).astype(np.uint8)


def sentinel2():
    out, data = {"ids": []}, {}
    for tag, iid in S2.items():
        it, bands, scl, tr, crs, b = s2_bands(iid)
        data[tag] = (bands, scl)
        stack = np.stack([bands[k] for k in ("B12", "B8A", "B04")]).astype("float32")
        path = COP / f"s2_swir_{tag}_{iid[11:19]}.tif"
        prov = save_tif(path, stack, tr, crs, {
            "service": "Copernicus Sentinel-2 L2A", "dataset": "B12/B8A/B04 surface reflectance, 20 m", "product_id": iid,
            "via": "Microsoft Planetary Computer STAC (anonymous SAS)", "datetime": it["properties"]["datetime"],
            "cloud_cover": it["properties"].get("eo:cloud_cover"), "window_utm": b, "crs": str(crs), "retrieved_at": now_iso()})
        out["ids"].append(iid)
        out[tag] = dict(prov, bounds_wgs84=transform_bounds(crs, "EPSG:4326", *b))
        Image.fromarray(np.dstack([stretch(bands["B12"], 0.02, 0.5), stretch(bands["B8A"], 0.02, 0.5), stretch(bands["B04"], 0.02, 0.35)])).save(WEB_IMG / f"s2_swir_{tag}.png")
        Image.fromarray(np.dstack([stretch(bands[k], 0.0, 0.3) for k in ("B04", "B03", "B02")])).save(WEB_IMG / f"s2_rgb_{tag}.png")
        print(f"s2 {tag} {iid}: valid={np.isfinite(bands['B12']).mean():.3f}")

    def nbr(bd):
        return (bd["B8A"] - bd["B12"]) / (bd["B8A"] + bd["B12"] + 1e-6)

    pre, pre_scl = data["pre"]
    for tag in ("post", "post2"):
        post, scl = data[tag]
        dnbr = nbr(pre) - nbr(post)
        clear = np.isin(scl, [4, 5, 6, 7, 11]) & np.isin(pre_scl, [4, 5, 6, 7, 11])  # vegetation, bare, water, unclassified, snow
        veg_before = nbr(pre) > 0.1
        burned = (dnbr > 0.27) & clear & veg_before & (post["B12"] > post["B8A"] * 0.6)
        ha = float(burned.sum() * 20 * 20 / 10000)
        active = np.nan_to_num(post["B12"]) > 0.6  # saturated SWIR = active flame front
        out[f"burned_ha_{tag}"] = round(ha, 1)
        out[f"active_fire_px_{tag}"] = int(active.sum())
        np.save(COP / f"s2_dnbr_{tag}.npy", dnbr.astype("float32"))
        np.save(COP / f"s2_burned_{tag}.npy", burned)
        rgb = np.dstack([stretch(post[k], 0.0, 0.3) for k in ("B04", "B03", "B02")]).astype(float)
        rgb[burned] = rgb[burned] * 0.35 + np.array([255, 60, 30]) * 0.65
        Image.fromarray(rgb.astype(np.uint8)).save(WEB_IMG / f"s2_dnbr_{tag}.png")
        print(f"dNBR {tag}: burned {ha:.0f} ha (dNBR>0.27), active-fire px {int(active.sum())}, clear={clear.mean():.2f}")
    out["method"] = "dNBR = NBR(pre) - NBR(post), NBR=(B8A-B12)/(B8A+B12); burned if dNBR > 0.27 on cloud-free pixels (SCL)"
    return out


def cdse_trace():
    out = []
    for day in ("2025-07-23", "2025-07-27"):
        flt = (f"Collection/Name eq 'SENTINEL-3' and contains(Name,'SL_2_LST') and ContentDate/Start gt {day}T00:00:00.000Z "
               f"and ContentDate/Start lt {day}T23:59:59.000Z and OData.CSC.Intersects(area=geography'SRID=4326;POINT({SITE['lon']} {SITE['lat']})')")
        r = get("https://catalogue.dataspace.copernicus.eu/odata/v1/Products", {"$filter": flt, "$top": 10, "$orderby": "ContentDate/Start"})
        for p in r.json()["value"]:
            if "_NT_" not in p["Name"]:
                continue
            out.append({"name": p["Name"], "id": p["Id"], "start": p["ContentDate"]["Start"], "publication": p["PublicationDate"],
                        "s3_path": p["S3Path"], "size": p["ContentLength"], "online": p["Online"],
                        "checksum": {c["Algorithm"]: c["Value"] for c in p.get("Checksum", [])},
                        "catalogue": "Copernicus Data Space Ecosystem OData", "queried_at": now_iso()})
    path = COP / "cdse_s3_trace.json"
    path.write_text(json.dumps(out, indent=2))
    write_provenance(path, {"service": "Copernicus Data Space Ecosystem", "dataset": "Sentinel-3 SLSTR L2 LST catalogue records", "via": "CDSE OData (no account)"})
    print(f"cdse trace: {len(out)} Sentinel-3 SLSTR LST products over the site")
    return out


def ems():
    url = "https://mapping.emergency.copernicus.eu/activations/api/activations/EMSR822/"
    d = get(url).json()
    d["url"] = "https://mapping.emergency.copernicus.eu/activations/EMSR822/"
    path = COP / "ems_emsr822.json"
    path.write_text(json.dumps(d, indent=2))
    write_provenance(path, {"service": "Copernicus Emergency Management Service", "dataset": "Rapid Mapping activation EMSR822", "via": url})
    print("ems:", d["name"], d["activationTime"])
    return d


def tles():
    groups = {"Sentinel-2": "SENTINEL-2", "Sentinel-3": "SENTINEL-3", "Landsat": "LANDSAT", "Galileo": "GSAT"}
    out = []
    for group, name in groups.items():
        try:
            lines = [l.rstrip() for l in get("https://celestrak.org/NORAD/elements/gp.php", {"NAME": name, "FORMAT": "tle"}, tries=2).text.splitlines() if l.strip()]
        except Exception as e:  # CelesTrak rate-limits; the globe degrades to fewer orbits
            print("tle", group, "failed:", e)
            continue
        for i in range(0, len(lines) - 2, 3):
            n = lines[i].strip()
            if group == "Landsat" and n not in ("LANDSAT 8", "LANDSAT 9"):
                continue
            if lines[i + 1].startswith("1 ") and lines[i + 2].startswith("2 "):
                out.append({"name": n, "group": group, "tle1": lines[i + 1], "tle2": lines[i + 2]})
    path = COP / "tle.json"
    if out:
        path.write_text(json.dumps(out, indent=1))
        write_provenance(path, {"service": "CelesTrak", "dataset": "NORAD GP element sets", "via": "celestrak.org gp.php"})
    print("tle:", {g: sum(o["group"] == g for o in out) for g in groups})
    return out


def blue_marble():
    path = WEB_IMG / "earth.jpg"
    r = get("https://gibs.earthdata.nasa.gov/wms/epsg4326/best/wms.cgi", {
        "SERVICE": "WMS", "REQUEST": "GetMap", "VERSION": "1.1.1", "LAYERS": "BlueMarble_ShadedRelief_Bathymetry", "FORMAT": "image/jpeg",
        "SRS": "EPSG:4326", "BBOX": "-180,-90,180,90", "WIDTH": 8192, "HEIGHT": 4096}, timeout=180)
    path.write_bytes(r.content)
    print("blue marble:", len(r.content) // 1024, "kB", sha256_bytes(r.content)[:12])


def main():
    COP.mkdir(parents=True, exist_ok=True)
    WEB_IMG.mkdir(parents=True, exist_ok=True)
    steps = sys.argv[1:] or ["landsat", "s2", "cdse", "ems", "tle", "earth"]
    idx_path = COP / "scenes.json"
    idx = json.loads(idx_path.read_text()) if idx_path.exists() else {}
    for name, fn in (("landsat", landsat), ("s2", sentinel2), ("cdse", cdse_trace), ("ems", ems), ("tle", tles), ("earth", blue_marble)):
        if name in steps:
            res = fn()
            if res is not None and name != "tle":
                idx[name] = res
            idx_path.write_text(json.dumps(idx, indent=1, default=str))


if __name__ == "__main__":
    main()
