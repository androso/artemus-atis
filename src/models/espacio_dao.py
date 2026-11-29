"""DAO para la tabla espacios_requeridos."""

from __future__ import annotations

from typing import Any, Optional

from .conexion import ConexionBD


class EspacioDAO:
    """Ejecuta operaciones SQL sobre la tabla espacios_requeridos."""

    def __init__(self, conexion_bd: ConexionBD) -> None:
        self._bd = conexion_bd

    def listar_por_proyecto(self, proyecto_id: str) -> list[dict[str, Any]]:
        conn = self._bd.obtener_conexion()
        rows = conn.execute(
            """
            SELECT id, proyecto_id, tipo, zona, cantidad, area_deseada,
                   es_personalizado, planta_preferida
            FROM espacios_requeridos
            WHERE proyecto_id = ?
            ORDER BY id
            """,
            (proyecto_id,),
        ).fetchall()
        result = []
        for row in rows:
            item = dict(row)
            item["es_personalizado"] = bool(item["es_personalizado"])
            result.append(item)
        return result

    def obtener_por_id(self, espacio_id: str) -> Optional[dict[str, Any]]:
        conn = self._bd.obtener_conexion()
        row = conn.execute(
            """
            SELECT id, proyecto_id, tipo, zona, cantidad, area_deseada,
                   es_personalizado, planta_preferida
            FROM espacios_requeridos
            WHERE id = ?
            """,
            (espacio_id,),
        ).fetchone()
        if not row:
            return None
        item = dict(row)
        item["es_personalizado"] = bool(item["es_personalizado"])
        return item

    def crear(
        self,
        espacio_id: str,
        proyecto_id: str,
        tipo: str,
        zona: str,
        cantidad: int,
        area_deseada: float,
        es_personalizado: bool,
        planta_preferida: int,
    ) -> dict[str, Any]:
        conn = self._bd.obtener_conexion()
        conn.execute(
            """
            INSERT INTO espacios_requeridos
                (id, proyecto_id, tipo, zona, cantidad, area_deseada, es_personalizado, planta_preferida)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                espacio_id,
                proyecto_id,
                tipo,
                zona,
                cantidad,
                area_deseada,
                1 if es_personalizado else 0,
                planta_preferida,
            ),
        )
        return self.obtener_por_id(espacio_id)  # type: ignore[return-value]

    def actualizar(
        self,
        espacio_id: str,
        tipo: str,
        zona: str,
        cantidad: int,
        area_deseada: float,
        planta_preferida: int,
    ) -> Optional[dict[str, Any]]:
        conn = self._bd.obtener_conexion()
        cur = conn.execute(
            """
            UPDATE espacios_requeridos
            SET tipo = ?, zona = ?, cantidad = ?, area_deseada = ?, planta_preferida = ?
            WHERE id = ?
            """,
            (tipo, zona, cantidad, area_deseada, planta_preferida, espacio_id),
        )
        if cur.rowcount == 0:
            return None
        return self.obtener_por_id(espacio_id)

    def actualizar_planta(self, espacio_id: str, planta_preferida: int) -> None:
        conn = self._bd.obtener_conexion()
        conn.execute(
            "UPDATE espacios_requeridos SET planta_preferida = ? WHERE id = ?",
            (planta_preferida, espacio_id),
        )

    def eliminar(self, espacio_id: str) -> bool:
        conn = self._bd.obtener_conexion()
        cur = conn.execute("DELETE FROM espacios_requeridos WHERE id = ?", (espacio_id,))
        return cur.rowcount > 0
