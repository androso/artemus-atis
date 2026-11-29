"""DAO para la tabla preferencias_vivienda."""

from __future__ import annotations

import json
from typing import Any, Optional

from .conexion import ConexionBD


class PreferenciasDAO:
    """Ejecuta operaciones SQL sobre la tabla preferencias_vivienda."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd

    def obtener_por_proyecto(self, proyecto_id: str) -> Optional[dict[str, Any]]:
        conn = self._bd.obtener_conexion()
        row = conn.execute(
            """
            SELECT id, proyecto_id, estilo, numero_plantas, estacionamientos,
                   ampliacion, distribucion_niveles_json
            FROM preferencias_vivienda
            WHERE proyecto_id = ?
            """,
            (proyecto_id,),
        ).fetchone()
        if not row:
            return None
        item = dict(row)
        item["ampliacion"] = bool(item["ampliacion"])
        item["distribucion_niveles"] = json.loads(item.pop("distribucion_niveles_json") or "{}")
        return item

    def guardar(
        self,
        pref_id: str,
        proyecto_id: str,
        estilo: str,
        numero_plantas: int,
        estacionamientos: int,
        ampliacion: bool,
        distribucion_niveles: dict[str, int],
    ) -> dict[str, Any]:
        conn = self._bd.obtener_conexion()
        distrib_json = json.dumps(distribucion_niveles, ensure_ascii=False)
        existente = self.obtener_por_proyecto(proyecto_id)
        if existente:
            conn.execute(
                """
                UPDATE preferencias_vivienda
                SET estilo = ?, numero_plantas = ?, estacionamientos = ?,
                    ampliacion = ?, distribucion_niveles_json = ?
                WHERE proyecto_id = ?
                """,
                (
                    estilo,
                    numero_plantas,
                    estacionamientos,
                    1 if ampliacion else 0,
                    distrib_json,
                    proyecto_id,
                ),
            )
        else:
            conn.execute(
                """
                INSERT INTO preferencias_vivienda
                    (id, proyecto_id, estilo, numero_plantas, estacionamientos,
                     ampliacion, distribucion_niveles_json)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    pref_id,
                    proyecto_id,
                    estilo,
                    numero_plantas,
                    estacionamientos,
                    1 if ampliacion else 0,
                    distrib_json,
                ),
            )
        return self.obtener_por_proyecto(proyecto_id)  # type: ignore[return-value]
