# Ajuste local de PDF.js 4.10.38

El módulo `pdf.mjs` comprueba el símbolo `folio.pdf.graphics-only` en el contexto
de canvas al inicializar `CanvasGraphics`. Solo el exportador de Word editable
activa esta opción. Así se renderiza el fondo de la página sin duplicar el texto
que se reconstruye como marcos editables. Las operaciones de texto que definen
un recorte gráfico conservan su tratamiento de recorte.
