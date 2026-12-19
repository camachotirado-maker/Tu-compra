#!/usr/bin/env python3
"""Build a static JSON catalogue for Tu Compra from public supermarket storefronts.

The data is unofficial and store/postcode dependent. It never fabricates missing prices.
"""
from __future__ import annotations

import json
import os
import re
import sys
import tempfile
from dataclasses import fields, is_dataclass
from datetime import date, datetime, timezone
from decimal import Decimal
from enum import Enum
from pathlib import Path
from typing import Any

POSTAL_CODE = os.environ.get("POSTAL_CODE", "11540")
OUT = Path("catalogo/catalogo.json")


def get(obj: Any, *names: str) -> Any:
    for name in names:
        if isinstance(obj, dict) and name in obj:
            value = obj[name]
        else:
            value = getattr(obj, name, None)
        if value is not None:
            return value
    return None


def plain(value: Any) -> Any:
    if value is None or isinstance(value, (str, int, float, bool)):
        return value
    if isinstance(value, Decimal):
        return float(value)
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, Enum):
        return value.value
    if is_dataclass(value):
        return {f.name: plain(getattr(value, f.name)) for f in fields(value)}
    if isinstance(value, dict):
        return {str(k): plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [plain(v) for v in value]
    slots = getattr(type(value), "__slots__", ())
    if slots:
        result = {}
        for key in slots:
            if isinstance(key, str) and not key.startswith("_") and hasattr(value, key):
                result[key] = plain(getattr(value, key))
        if result:
            return result
    if hasattr(value, "__dict__"):
        return {k: plain(v) for k, v in vars(value).items() if not k.startswith("_")}
    return str(value)


def text_value(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, dict):
        return str(value.get("name") or value.get("title") or value.get("label") or "").strip()
    return str(get(value, "name", "title", "label", "display_name") or "").strip()


def money_value(value: Any) -> float | None:
    if value is None:
        return None
    if isinstance(value, (int, float, Decimal)):
        return float(value)
    raw = get(value, "amount", "value", "current_price", "price")
    if raw is not None and raw is not value:
        return money_value(raw)
    if isinstance(value, str):
        match = re.search(r"(\d+[,.]\d{1,2})", value.replace(".", "").replace(",", "."))
        if match:
            try:
                return float(match.group(1))
            except ValueError:
                return None
    return None


def category_text(product: Any) -> str:
    raw = get(product, "category_name", "category", "subcategory", "category_path", "department", "family")
    if isinstance(raw, (list, tuple)):
        parts = [text_value(x) for x in raw]
        raw_text = " ".join(x for x in parts if x)
    else:
        raw_text = text_value(raw) or str(raw or "")
    s = raw_text.casefold()
    name = str(get(product, "name", "title", "display_name", "product_name") or "").casefold()
    s += " " + name

    groups = [
        ("Fruta y verdura", r"fruta|verdura|hortaliza|patata|tomate|manzana|plátano"),
        ("Carne y charcutería", r"carne|pollo|cerdo|ternera|vacuno|charcut|embutido|jam[oó]n|salchicha"),
        ("Pescado y marisco", r"pescado|marisco|salm[oó]n|at[uú]n|merluza"),
        ("Lácteos y huevos", r"l[aá]ct|leche|yogur|queso|huevo|mantequilla|nata|natilla"),
        ("Panadería y desayuno", r"panader|pan |boll|pastel|desayuno|cereal|tostada|galleta"),
        ("Despensa, arroz y pasta", r"pasta|arroz|legumbre|conserva|aceite|salsa|especia|harina"),
        ("Bebidas", r"bebida|agua|refresco|zumo|cerveza|vino|caf[eé]|infusi[oó]n"),
        ("Congelados y preparados", r"congel|helado|pizza|preparado|precocinado"),
        ("Dulces y aperitivos", r"chocolate|dulce|snack|aperitivo|caramelo|fruto seco|mermelada|natilla"),
        ("Limpieza del hogar", r"limpieza|detergente|lavavajilla|suavizante"),
        ("Higiene y cuidado personal", r"higiene|cuidado|cosm[eé]tica|pañal|afeitado|champ[uú]|desodorante"),
        ("Mascotas", r"mascota|perro|gato"),
        ("Hogar y cocina", r"hogar|cocina|menaje|vajilla|sart[eé]n|cacerola|textil"),
        ("Herramientas y bricolaje", r"herramient|bricolaje|taladro|atornillador|parque|jard[ií]n"),
        ("Ropa y calzado", r"ropa|calzado|zapato|camiseta|pantal[oó]n|calcet[ií]n"),
        ("Electrónica y electrodomésticos", r"electr[oó]nica|electrodom[eé]stico|televisor|auricular|cargador"),
        ("Juguetes y ocio", r"juguete|ocio|deporte|camping|juego|libro"),
    ]
    for label, pattern in groups:
        if re.search(pattern, s):
            return label
    return "Otros productos"


def product_record(product: Any, shop: str, extra_category: str = "") -> dict[str, Any] | None:
    name = str(get(product, "name", "title", "display_name", "product_name") or "").strip()
    if not name:
        return None
    pid = get(product, "id", "product_id", "sku", "code", "gtin")
    if pid is None:
        return None
    brand = get(product, "brand")
    if not brand:
        info = get(product, "info")
        brand = get(info, "brand") if info is not None else None
    price_obj = get(product, "price")
    price = money_value(price_obj)
    price_text = ""
    if price_obj is not None:
        price_text = str(get(price_obj, "unit_price_text", "base_price_text", "display", "text") or "")
    if price_text in ("None", "") and isinstance(price_obj, str):
        price_text = price_obj
    category = extra_category or category_text(product)
    image = ""
    photo = get(product, "photo", "image", "thumbnail")
    if photo is not None:
        url = get(photo, "url", "src", "image_url")
        if isinstance(url, str):
            image = url
        elif callable(url):
            try:
                image = str(url(width=500, height=500, fit="contain"))
            except Exception:
                image = ""
    return {
        "name": name,
        "shop": shop,
        "category": category,
        "brand": text_value(brand),
        "product_id": str(pid or ""),
        "price": price,
        "price_text": price_text,
        "image": image,
    }


def nested_products(value: Any, shop: str, category: str = "") -> list[dict[str, Any]]:
    """Extract product-like objects from offer/leaflet containers."""
    output: list[dict[str, Any]] = []
    seen_obj: set[int] = set()

    def walk(node: Any) -> None:
        if node is None or id(node) in seen_obj:
            return
        if not isinstance(node, (str, int, float, bool)):
            seen_obj.add(id(node))
        rec = product_record(node, shop, category)
        if rec:
            output.append(rec)
            return
        if isinstance(node, dict):
            for v in node.values():
                walk(v)
        elif isinstance(node, (list, tuple, set)):
            for v in node:
                walk(v)
        elif is_dataclass(node):
            for f in fields(node):
                walk(getattr(node, f.name))
        else:
            slots = getattr(type(node), "__slots__", ())
            for key in slots if isinstance(slots, tuple) else ():
                if isinstance(key, str) and not key.startswith("_"):
                    walk(getattr(node, key, None))
    walk(value)
    return output


def dedupe(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    result: dict[str, dict[str, Any]] = {}
    for row in rows:
        key = (row["shop"] + "|" + (row["product_id"] or row["name"].casefold()))
        if key not in result:
            result[key] = row
        else:
            old = result[key]
            for field in ("price", "price_text", "image", "brand"):
                if not old.get(field) and row.get(field):
                    old[field] = row[field]
    return list(result.values())


def main() -> int:
    try:
        from supermercapy import Lidl, Mercadona
    except Exception as exc:
        print(f"No se pudo importar supermercapy: {exc}", file=sys.stderr)
        return 2

    products: list[dict[str, Any]] = []
    status = {"Mercadona": False, "Lidl": False}
    warnings: list[str] = []
    details: dict[str, Any] = {}

    # Mercadona's indexed catalogue is partitioned and exposes a reconciliation flag.
    try:
        with Mercadona.from_postal_code(POSTAL_CODE) as client:
            details["mercadona_warehouse"] = str(get(client, "warehouse") or "")
            indexed = client.get_indexed_catalog()
            indexed_products = list(get(indexed, "products") or [])
            products.extend(r for p in indexed_products if (r := product_record(p, "Mercadona")))
            reconciled = bool(get(indexed, "reconciled"))
            status["Mercadona"] = True
            details["mercadona_reconciled"] = reconciled
            details["mercadona_indexed_count"] = len(indexed_products)
            if not reconciled:
                warnings.append("Mercadona: el índice no confirmó que se hayan recuperado todas las referencias.")
            # Add the category-tree listing too; it can contain items absent from the search index.
            try:
                products.extend(r for p in client.iter_catalog() if (r := product_record(p, "Mercadona")))
            except Exception as exc:
                warnings.append(f"Mercadona: no se pudo completar el recorrido por categorías ({type(exc).__name__}).")
    except Exception as exc:
        warnings.append(f"Mercadona: error al consultar el catálogo ({type(exc).__name__}: {exc}).")

    # Lidl's sitemap catalogue covers shop and in-store grocery products; add current campaigns and bazaar leaflets.
    try:
        with Lidl.from_postal_code(POSTAL_CODE) as client:
            details["lidl_region"] = get(client, "region")
            details["lidl_zone"] = get(client, "zone")
            lidl_count = 0
            for product in client.iter_catalog():
                rec = product_record(product, "Lidl")
                if rec:
                    products.append(rec)
                    lidl_count += 1
            details["lidl_catalog_count"] = lidl_count

            for week in ("current", "next", "weekend", "weekend_next", "permanent_cuts", "other_brands"):
                try:
                    offers = client.get_offers(week=week)
                    products.extend(nested_products(offers, "Lidl", "Otros productos"))
                except Exception as exc:
                    warnings.append(f"Lidl: no se pudo leer la campaña {week} ({type(exc).__name__}).")

            try:
                leaflets = client.get_leaflets()
                for leaflet in leaflets:
                    identifier = get(leaflet, "identifier", "id", "slug")
                    if not identifier:
                        continue
                    try:
                        detail = client.get_leaflet(str(identifier))
                        products.extend(nested_products(detail, "Lidl", "Hogar y cocina"))
                    except Exception as exc:
                        warnings.append(f"Lidl: no se pudo leer un folleto ({type(exc).__name__}).")
            except Exception as exc:
                warnings.append(f"Lidl: no se pudieron consultar los folletos ({type(exc).__name__}).")

            status["Lidl"] = lidl_count > 0
    except Exception as exc:
        warnings.append(f"Lidl: error al consultar el catálogo ({type(exc).__name__}: {exc}).")

    products = dedupe(products)
    if not products:
        print("No se ha podido obtener ningún producto; no se sobrescribe el catálogo anterior.", file=sys.stderr)
        return 1

    counts = {
        "Mercadona": sum(1 for p in products if p["shop"] == "Mercadona"),
        "Lidl": sum(1 for p in products if p["shop"] == "Lidl"),
    }
    payload = {
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "postal_code": POSTAL_CODE,
        "source": "supermercapy (cliente no oficial de las tiendas online públicas)",
        "status": status,
        "counts": counts,
        "details": details,
        "warnings": warnings,
        "products": products,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile("w", encoding="utf-8", dir=OUT.parent, delete=False) as tmp:
        json.dump(payload, tmp, ensure_ascii=False, separators=(",", ":"))
        tmp.write("\n")
        tmp_path = Path(tmp.name)
    tmp_path.replace(OUT)
    print(f"Catálogo escrito: {OUT}; Mercadona={counts['Mercadona']}; Lidl={counts['Lidl']}")
    for warning in warnings:
        print("AVISO:", warning)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
