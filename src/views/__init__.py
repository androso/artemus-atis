"""Capa de presentación (capa_presentacion, «view») de Artemus App.

Solo captura entradas, coordina peticiones con la capa lógica y presenta
respuestas. No contiene SQL, validaciones de negocio ni dependencias hacia src/models.
"""

from .frm_espacios import FrmEspacios
from .frm_generador_layout import FrmGeneradorLayout
from .frm_login import FrmLogin
from .frm_terreno import FrmTerreno
from .web_server import ArtemusViewsBundle, crear_servidor_http

__all__ = [
    "FrmLogin",
    "FrmTerreno",
    "FrmEspacios",
    "FrmGeneradorLayout",
    "ArtemusViewsBundle",
    "crear_servidor_http",
]
