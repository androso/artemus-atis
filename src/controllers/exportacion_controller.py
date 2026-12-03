"""Exportación técnica de la geometría aceptada."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
import unicodedata

from src.controllers.proyecto_controller import ProyectoController
from src.controllers.exportacion_formatos import generar_dxf
from src.controllers.exportacion_pdf import generar_pdf
from src.models.propuesta_dao import PropuestaDAO
from src.models.version_layout_dao import VersionLayoutDAO
from src.controllers.exceptions import ErrorAutenticacion, ErrorNegocio, ErrorNoEncontrado, ErrorValidacion


FORMATOS = {"pdf": (generar_pdf, "application/pdf"), "dxf": (generar_dxf, "application/dxf")}


class ExportacionController:
    def __init__(self, conexion_bd, directorio_exportacion="exports"):
        self._bd = conexion_bd
        self._proyectos = ProyectoController(conexion_bd)
        self._propuestas = PropuestaDAO(conexion_bd)
        self._versiones = VersionLayoutDAO(conexion_bd)
        self._directorio = Path(directorio_exportacion)

    def exportar(self, proyecto_id, formato, version_id=None, *, usuario=None):
        if formato not in FORMATOS:
            raise ErrorValidacion("Formato de exportación inválido.")
        with self._bd.bloqueo:
            if usuario is None:
                raise ErrorAutenticacion("Inicie sesión para exportar la propuesta.")
            proyecto = self._proyectos.verificar_acceso(proyecto_id, usuario)
            propuesta = self._propuestas.obtener_por_proyecto(proyecto_id)
            if version_id is not None:
                version = self._versiones.obtener_por_id(version_id)
                if not propuesta or not version or version["propuesta_id"] != propuesta["propuesta_id"]:
                    raise ErrorNoEncontrado("Versión no encontrada.")
            else:
                version = self._versiones.obtener_aceptada(propuesta["propuesta_id"]) if propuesta else None
            if not version or version["estado"] != "ACEPTADA":
                raise ErrorNegocio("Solo se puede exportar una propuesta aceptada.")

        fecha = datetime.now(timezone(timedelta(hours=-6))).date()
        nombre_ascii = unicodedata.normalize("NFKD", proyecto["nombre"]).encode("ascii", "ignore").decode()
        nombre = re.sub(r"[^A-Za-z0-9]+", "_", nombre_ascii).strip("_")[:120] or "Proyecto"
        codigo = version["codigo_version"]
        sufijo = codigo.removesuffix(".0")
        archivo = f"{nombre}_{sufijo}_{fecha:%Y%m%d}.{formato}"
        generar, mime = FORMATOS[formato]
        contenido = generar(proyecto, version, fecha)
        directorio = self._directorio / proyecto_id / version["version_id"]
        directorio.mkdir(parents=True, exist_ok=True)
        temporal = None
        try:
            with NamedTemporaryFile(dir=directorio, delete=False) as salida:
                temporal = Path(salida.name)
                salida.write(contenido)
            temporal.replace(directorio / archivo)
        finally:
            if temporal is not None:
                temporal.unlink(missing_ok=True)
        return {"ok": True, "contenido": contenido, "mime_type": mime, "nombre_archivo": archivo}
