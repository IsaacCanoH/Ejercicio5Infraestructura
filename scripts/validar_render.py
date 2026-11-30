"""Valida la estructura del Blueprint sin aprovisionar recursos."""

import json
from pathlib import Path
import sys
from urllib.error import URLError
from urllib.request import urlopen

import yaml
from jsonschema.validators import validator_for


def main():
    blueprint = Path(__file__).resolve().parents[1] / "render.yaml"
    try:
        with blueprint.open(encoding="utf-8") as archivo:
            contenido = yaml.safe_load(archivo)
        with urlopen("https://render.com/schema/render.yaml.json", timeout=30) as respuesta:
            esquema = json.load(respuesta)
    except (OSError, URLError, ValueError, yaml.YAMLError) as error:
        print(f"No se pudo preparar la validacion: {error}", file=sys.stderr)
        return 1

    validador = validator_for(esquema)
    validador.check_schema(esquema)
    errores = sorted(
        validador(esquema).iter_errors(contenido),
        key=lambda error: tuple(str(parte) for parte in error.absolute_path),
    )
    for error in errores:
        ruta = ".".join(str(parte) for parte in error.absolute_path) or "raiz"
        print(f"{ruta}: {error.message}", file=sys.stderr)
    if errores:
        return 1

    print("render.yaml cumple el esquema oficial de Render.")
    print("Validacion estructural completada; no se modificaron recursos.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
