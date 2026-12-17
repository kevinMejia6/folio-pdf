# Folio PDF

Visor y editor PDF local con HTML, CSS, JavaScript y Tailwind CSS. Usa PDF.js 4.10 para leer
y mostrar PDF, pdf-lib 1.17 para escribirlos, docx 9.6 para generar archivos Word y fflate 0.8
para leer el ZIP de un DOCX. Las librerías y fuentes se sirven desde `vendor/`. Los documentos
y las firmas se procesan en el navegador. La conversión funciona sin conexión a internet y
no necesita Word, LibreOffice ni otro componente del sistema.

## Abrir la aplicación

```bash
npm start          # http://localhost:5178
```

Se necesita Node 18 o superior. El servidor estático escucha solo en la interfaz local.
Para iniciar la aplicación basta con `npm start`. Los módulos y el worker de PDF.js
requieren que se sirva por HTTP.

## Herramientas de documentos

### Agregar firma

1. Abre un PDF y pulsa **Agregar firma** en la barra del documento o en **Todas las herramientas**.
2. Elige **Subir imagen** para cargar un PNG o JPG, o **Escribir firma** para generar una
   firma visual en letra cursiva. Folio conserva la transparencia de la imagen o elimina
   automáticamente un fondo uniforme. Si el fondo y el trazo no se pueden distinguir,
   Folio muestra un aviso. Revisa la vista previa y pulsa **Colocar en el PDF**.
3. Haz clic o toca una página. Arrastra la firma para moverla y usa el tirador de esquina
   para redimensionarla manteniendo su proporción. Usa **Eliminar firma** o **Supr** para quitarla.
4. Pulsa **Guardar** o **Descargar una copia**. La firma visual queda incrustada como sello PDF
   y se puede editar al reabrir el archivo en Folio. La firma no lleva certificado digital.

### Editar PDF y agregar pies de página

- Activa **Editar PDF** y haz clic directamente en una frase o en el texto de una celda.
  Escribe sobre la página y pulsa **Aplicar** o Intro. Para cambiar solo parte de una línea,
  usa **Editar selección** en el menú flotante al seleccionar el texto. Folio lo sustituye en el contenido
  de la página y mantiene la posición del texto vecino. El reemplazo se ajusta al espacio original
  y puede usar una fuente similar. La edición requiere texto seleccionable en la página y una
  codificación compatible. Quedan fuera imágenes escaneadas, texto dentro de formularios gráficos
  y ciertas fuentes o estructuras PDF. Se conserva la composición de la página, incluidas las
  filas y columnas de las tablas.
- Con **Editar PDF** también puedes pulsar una imagen incrustada compatible para reemplazarla
  por un PNG/JPG o quitarla. Las imágenes construidas con vectores, máscaras y composiciones
  anidadas pueden quedar fuera. Los cambios de texto e imagen admiten deshacer y rehacer.
- Con **Añadir texto** puedes colocar un cuadro nuevo. Haz doble clic en un cuadro de Folio o
  pulsa **Editar texto** para modificarlo. Usa **Eliminar texto** o **Supr** para quitarlo.
- Abre **Pie de página**, escribe el texto o activa la numeración, indica el intervalo y elige
  la alineación. Vuelve al mismo diálogo para cambiar o quitar el pie aplicado por Folio.
  Revisa el margen inferior, pues el pie se coloca sobre la página existente.
- Abre **Numerar páginas** para poner solo el número de página. Elige el formato (`1`,
  `Página 1`, `Página 1 de 10`, `1 / 10` o `- 1 -`), la posición (arriba o abajo; izquierda,
  centro o derecha), el intervalo, el número con el que empieza y el tamaño. El total es el
  último número del intervalo: si numeras de la página 3 a la 10 empezando en 1, la última
  dirá «8 de 8». La numeración es independiente del pie y se puede combinar con él; si los dos
  van abajo, Folio avisa para que no se encimen. Vuelve al diálogo para cambiarla o quitarla.
  Si después mueves, insertas o quitas páginas, aplica la numeración de nuevo.
- Guarda el PDF para conservar los cambios. Los cuadros, pies y números se guardan con texto vectorial
  y se pueden seguir editando en Folio. La fuente PDF de estas herramientas admite el alfabeto
  latino y signos comunes.

### Convertir PDF y Word

**PDF a Word** y **Word a PDF** están en **Inicio**, en el menú global y en el panel
**Todas las herramientas**. Elige un archivo y pulsa el botón de descarga. Para PDF a Word
también puedes elegir un PDF que ya tengas abierto.

- **PDF a Word** ofrece tres modos:
  - **Documento Word normal** es el inicial. Une líneas consecutivas en párrafos y
    reconstruye tablas detectables como tablas de Word. Permite editar y reorganizar
    el contenido con el flujo normal de Word. Pueden cambiar la paginación y el diseño,
    y se omiten fondos superpuestos al texto y franjas gráficas repetidas en los márgenes.
  - **Mantener distribución con texto editable** coloca los gráficos y el texto en sus
    coordenadas de página. El texto se edita en marcos. En tablas densas la cuadrícula
    puede mantenerse como gráfico.
  - **Conservar diseño como imagen** coloca una imagen de cada página en el DOCX y
    mantiene su apariencia y orden.
  En ambos modos editables puedes activar **Reconocer texto en imágenes y escaneos (OCR)**.
  Tesseract.js 6.0.1, su motor 6.0.0 y los modelos de español e inglés se sirven desde `vendor/ocr/` y el
  reconocimiento se hace en el navegador. Revisa nombres, cifras, tablas escaneadas y texto
  pequeño. Los rótulos sobre fondos complejos pueden seguir como gráficos. En **Documento Word
  normal** los gráficos restantes de un escaneo se insertan como imágenes y pueden cambiar de
  posición. Si no se recupera texto, se conserva la página como imagen.
- **Word a PDF** genera un PDF con texto seleccionable. Conserva párrafos, tablas sencillas,
  saltos de página, márgenes, formato común de texto e imágenes incrustadas compatibles.
  Admite DOCX de hasta 180 MB una vez descomprimidos.
- La composición puede variar. En los modos editables de PDF a Word, las tablas complejas, las columnas, el orden de lectura,
  los gráficos vectoriales y las anotaciones pueden perderse o reorganizarse. En Word a PDF
  las fuentes se sustituyen por fuentes PDF estándar, algunos caracteres pueden sustituirse
  por `?`, y se pueden omitir encabezados, pies, notas, gráficos, imágenes vinculadas,
  cuadros flotantes y otros elementos complejos. Las listas se aproximan con viñetas y las
  tablas con celdas combinadas, estilos o anchos especiales se simplifican. La conversión
  local está orientada a documentos de formato común.

### Organizar páginas

Con un PDF abierto, entra en **Organizar páginas**. Selecciona una página para subirla,
bajarla, girarla o quitarla de la lista. **Insertar PDF** agrega archivos del equipo
después de la selección. También puedes insertar las páginas de otra pestaña abierta o añadir una **Página en blanco**.
**Aplicar al PDF actual** actualiza la misma pestaña sin guardar ni descargar. Conserva
las anotaciones pendientes y permite deshacer o rehacer la operación. Al insertar páginas
se mantienen los campos editables, marcadores y adjuntos del PDF actual. Los campos del
PDF insertado se incorporan como contenido fijo. Al quitar páginas originales se genera
una nueva estructura en la misma pestaña, con los campos como contenido fijo y sin
los marcadores ni los adjuntos del documento.

### Extraer o dividir PDF

Abre **Extraer o dividir PDF** y elige **Extraer la selección a un PDF**. Introduce páginas
y rangos, como `2, 4-6`, para copiar esas páginas en el orden indicado. Para dividir todo el
documento, elige **Dividir por número de páginas**. Folio descarga un ZIP con las partes.
Las dos opciones incluyen los cambios pendientes y dejan disponible el PDF abierto. En los
archivos generados, los campos rellenados quedan como contenido fijo. Los marcadores y
adjuntos del documento original quedan fuera.

### Unir PDF

1. Abre **Unir PDF** desde Inicio, el menú global o el panel de herramientas.
2. Si hay un PDF activo, Folio lo agrega a la lista con sus cambios pendientes. Añade
   otro archivo o usa **Agregar abierto** para incluir una pestaña diferente.
3. Ordena las entradas con **Subir** y **Bajar** y retira las que sobren con **Quitar**.
4. Pulsa **Unir y abrir en Folio** para ver el resultado en otra pestaña sin descargarlo,
   o **Unir y descargar PDF** para obtener el archivo. Se copian todas las páginas en el
   orden de la lista. Los formularios compatibles se incorporan como contenido fijo. Los marcadores, adjuntos de
   documento y firmas digitales quedan fuera de la unión. Los PDF cifrados no se pueden unir.

## Cómo se guardan los cambios

- **Formularios.** PDF.js escribe los valores con `saveDocument` y genera sus apariencias.
- **Anotaciones.** Folio escribe anotaciones PDF estándar con su apariencia y con metadatos
  propios para volver a editarlas al reabrir el PDF. Los sellos de firma siguen el mismo proceso.
- **Guardar (Ctrl/⌘+S).** En Chrome y Edge puede sobrescribir el archivo original al confirmar
  los permisos del navegador. Cuando el navegador no ofrece ese acceso, descarga el PDF.
  **Descargar una copia** siempre descarga.

## Desarrollo y pruebas

```bash
npm install
npm run build:css            # recompila css/app.css a partir de css/input.css
npm start                    # mantener abierto en otra terminal
npm test                     # suite original y pruebas nuevas, con Chrome instalado
npm run test:document-tools   # firma, edición, conversiones y organización de páginas
```

La suite de documentos verifica una firma guardada y renderizada en el PDF, su reapertura,
movimiento, proporción y borrado, la eliminación del fondo de un JPG y la firma escrita. También inspecciona las partes del
DOCX generado y vuelve a leer los PDF para comprobar texto, imágenes, tablas sencillas,
saltos de página y orden de unión. La suite comprueba la inserción de páginas en blanco,
el orden de extracción y los PDF del ZIP al dividir. También verifica los cuadros de texto, los pies
numerados por intervalo y cómo se conservan al convertir a Word. Para la edición directa,
comprueban que el texto sustituido desaparezca del contenido extraíble, que el texto vecino
se conserve y que funcionen deshacer y rehacer. Las pruebas generan muestras en `tests/output/` y
comprueban que las solicitudes HTTP de la página se mantengan en el origen local.

```
index.html                                Estructura y controles
css/input.css → css/app.css               Estilos y componentes Tailwind
js/main.js                                Arranque, tema y menú principal
js/core/document.js                       Interacción con PDF.js y guardado
js/core/annotations-io.js                 Anotaciones PDF y sellos de firma
js/core/pdf-to-docx.js                     Conversión a DOCX visual o editable
js/core/pdf-table-grid.js                  Detección de cuadrículas para tablas editables
js/core/docx-to-pdf.js                     Conversión local de WordprocessingML a PDF
js/core/merge.js                          Unión ordenada de páginas PDF
js/core/page-numbers.js                   Formatos y colocación de la numeración
js/ui/page-numbers.js                     Diálogo «Numerar páginas»
js/ui/document-tools.js                   Diálogos de firma, conversión y unión
js/ui/signature-layer.js                  Posición y tamaño de la firma sobre la página
tests/                                    Archivos y casos de prueba con Playwright
```

## Ramas y servidor

- `DESARROLLO`: aquí se trabaja y se prueba.
- `PRODUCCION`: lo que corre en el servidor físico. Cuando algo está probado en `DESARROLLO`,
  se pasa a `PRODUCCION` y se sube a GitHub. El servidor lo jala solo en menos de 2 minutos.

### Instalar en el servidor (Ubuntu o Debian, una sola vez)

```bash
curl -fsSL https://raw.githubusercontent.com/kevinMejia6/folio-pdf/PRODUCCION/deploy/instalar-servidor.sh | sudo bash
```

El instalador hace lo siguiente:

- Revisa que haya git y Node 18 o superior.
- Crea el usuario de sistema `folio` y clona la rama `PRODUCCION` en `/opt/folio-pdf`.
- Deja el visor como servicio `folio-pdf` en el puerto 5178, abierto a la red.
- Activa el temporizador `folio-pdf-actualizar`, que revisa `PRODUCCION` cada 2 minutos.

Para usar otro puerto, se instala con `PUERTO=8080`, así:
`curl … | sudo PUERTO=8080 bash`. La configuración queda en `/etc/default/folio-pdf`.

Si después de actualizar el visor no responde, regresa solo a la versión anterior y no vuelve a
intentar ese commit. Para corregirlo hay que subir un commit nuevo a `PRODUCCION`. Si cambia
`deploy/actualizar.sh`, se vuelve a correr el instalador para que el servidor use la versión nueva.

```bash
journalctl -u folio-pdf-actualizar -n 20   # ver las actualizaciones
journalctl -u folio-pdf -n 50              # ver el visor
sudo systemctl start folio-pdf-actualizar  # actualizar en este momento
```

## Otras limitaciones

- Las anotaciones de terceros son visibles. Su edición en Folio requiere que el archivo
  lleve los metadatos de Folio.
- Los PDF cifrados se pueden abrir y rellenar con su contraseña. Folio no añade anotaciones
  ni firmas visuales a estos archivos. PDF a Word tampoco admite archivos protegidos.
- Los formularios XFA puros y el JavaScript de los formularios no son compatibles.
- El giro del visor solo modifica la vista. La impresión rasteriza cada página a 150 ppp.
- Folio guarda hasta 20 recientes en IndexedDB, con copias de hasta 80 MB por archivo.
- El zoom táctil en móvil usa los botones +/−. En trackpad funciona el gesto de pellizco.
