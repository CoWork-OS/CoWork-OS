<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="../screenshots/cowork-os-sl-dark-logo.png">
    <source media="(prefers-color-scheme: light)" srcset="../screenshots/cowork-os-sl-color-logo.png">
    <img src="../screenshots/cowork-os-sl-color-logo.png" alt="CoWork OS" width="600">
  </picture>
</p>

<h3 align="center">La alternativa gratuita y de código abierto a Claude Cowork que se ejecuta en tu propio ordenador.</h3>

<p align="center"><strong>Alquila el modelo. Lo demás es tuyo.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/cowork-os"><img src="https://img.shields.io/npm/v/cowork-os.svg" alt="npm"></a>
  <a href="https://github.com/CoWork-OS/CoWork-OS/actions/workflows/ci.yml"><img src="https://github.com/CoWork-OS/CoWork-OS/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://opensource.org/licenses/MIT"><img src="https://img.shields.io/badge/License-MIT-yellow.svg" alt="Licencia MIT"></a>
  <a href="https://github.com/CoWork-OS/CoWork-OS/discussions"><img src="https://img.shields.io/github/discussions/CoWork-OS/CoWork-OS" alt="Debates"></a>
  <a href="https://discord.gg/UjykKwjhRC"><img src="https://img.shields.io/discord/1561115815695097986?label=Discord&logo=discord&logoColor=white" alt="Discord"></a>
  <a href="https://x.com/Cowork_os"><img src="https://img.shields.io/badge/X-%40Cowork__os-black?logo=x&logoColor=white" alt="X: @Cowork_os"></a>
  <a href="https://github.com/CoWork-OS/CoWork-OS/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22"><img src="https://img.shields.io/github/issues/CoWork-OS/CoWork-OS/good%20first%20issue" alt="Incidencias para empezar"></a>
</p>

<p align="center">
  <a href="../README.md">English</a> &middot; <a href="README.zh-CN.md">简体中文</a> &middot; <strong>Español (España)</strong>
</p>

CoWork OS es una alternativa gratuita y de código abierto a Claude Cowork: una aplicación de escritorio con agentes de IA para macOS y Windows que realiza tareas por ti en tu propio ordenador, con archivos, documentos, el navegador, tu bandeja de entrada y tareas programadas. Claude ahora ejecuta las tareas Pro y Max en la nube de Anthropic; CoWork OS las ejecuta en tu ordenador con el modelo que elijas. Usa tu propia clave de API de OpenAI, Anthropic, Gemini, OpenRouter y otros proveedores, o ejecuta modelos locales con Ollama, y envíale mensajes desde WhatsApp, Telegram o Slack, lo que también lo convierte en una alternativa de escritorio a OpenClaw. Cada acción es visible a medida que ocurre y, con el perfil predeterminado **Solicitar aprobación**, el agente trabaja con libertad dentro de tu espacio de trabajo, pero se detiene y pregunta antes de actuar fuera de él: enviar, acceder a la red, usar credenciales, exportar o acceder a archivos fuera del espacio de trabajo. Tu espacio de trabajo, tu memoria, tus skills y tu historial permanecen en tu ordenador. Los proveedores de modelos pueden cobrar por el uso y reciben los datos necesarios para las tareas que ejecutes. [Lo que es tuyo](../docs/what-you-own.md)

<p align="center">
  <img src="../resources/branding/images/readme-demo.gif" alt="Una tarea en CoWork OS: el plan se completa, el agente pide aprobación antes de ejecutar un comando y la hoja de cálculo terminada se abre junto al chat" width="820">
</p>

<p align="center"><sub>Licencia MIT · se ejecuta en tu ordenador · más de 17.000 pruebas automatizadas · <a href="../ZeroLeaks-Report-jn70f56art03m4rj7fp4b5k9p180aqfd.pdf">evaluación de seguridad independiente</a> · <a href="../docs/security-guide.md#post-quantum-readiness">preparado para la poscuántica</a> · contribuciones bienvenidas</sub></p>

## Qué puedes hacer con él

- **Convierte una carpeta de archivos en trabajo terminado.** «Haz una hoja de cálculo con estas facturas y un total por proveedor»: la hoja de cálculo se abre junto al chat, editable, y puedes pedir cambios al momento.
- **Saca adelante tu bandeja de entrada sin perder el control.** Clasifica, resume y redacta respuestas de los correos; nada se envía hasta que lo apruebes.
- **Investiga en un navegador que puedes ver.** El agente navega en una ventana de la que puedes tomar el control en cualquier momento y te entrega un informe con sus fuentes.
- **Programa un bot.** Un bot con memoria propia publica un resumen matutino en Telegram, Slack o Discord y te pregunta antes de actuar fuera de su alcance.
- **Crea modelos 3D y assets de videojuegos.** «Haz un cofre del tesoro low-poly para mi juego de Godot»: Meshy lo construye, la tarjeta de aprobación indica primero el coste en créditos, y el modelo aparece en el chat como una vista 3D que puedes girar, animar y descargar. [Modelos 3D con Meshy](../docs/meshy-3d.md)
- **Trabaja con código y cada comando a la vista.** Pestañas de terminal reales, diffs y ejecuciones de pruebas en la línea de tiempo, y aprobaciones para todo lo arriesgado.
- **Mantén todo en local si quieres.** Ejecuta Ollama o LM Studio en tu propio ordenador, o inicia sesión con OpenRouter y usa modelos gratuitos sin necesidad de copiar ninguna clave de API.

<table>
  <tr>
    <td width="33%"><img src="../resources/branding/images/readme-today.webp" alt="Today: una tarjeta por cada decisión que necesita de ti"></td>
    <td width="33%"><img src="../resources/branding/images/readme-approval.webp" alt="Una tarjeta de aprobación en mitad de una tarea"></td>
    <td width="33%"><img src="../resources/branding/images/readme-workbench.webp" alt="Una hoja de cálculo generada abierta junto a la conversación"></td>
  </tr>
  <tr>
    <td align="center"><sub>Today: lo que necesita de ti, una tarjeta por cada asunto</sub></td>
    <td align="center"><sub>Cada paso arriesgado espera tu respuesta</sub></td>
    <td align="center"><sub>Los resultados se abren junto al chat</sub></td>
  </tr>
</table>

| | |
| --- | --- |
| **Ver cada paso y aprobar los arriesgados** | La línea de tiempo muestra cada archivo leído, comando y edición a medida que ocurren. Los perfiles de acceso (**Solicitar aprobación**, **Aprobar por mí**, **Acceso completo**, **Personalizado**) deciden qué espera tu respuesta, y los límites estrictos se mantienen incluso si apruebas. [Perfiles de acceso](../docs/access-profiles.md) |
| **Obtén archivos terminados, no solo respuestas** | Documentos, hojas de cálculo, presentaciones, páginas web y PDF se abren junto al agente, editables, y puedes pedir cambios sin empezar de nuevo. [Everything Workbench](../docs/everything-workbench.md) |
| **Una bandeja de entrada que redacta; tú envías** | Clasificación en local, búsqueda en todo tu correo y borradores de respuesta. Nada se envía sin tu confirmación. [Inbox Agent](../docs/inbox-agent.md) |
| **Un navegador que puedes observar y controlar** | Pestañas reales que permanecen cargadas, descargas e historial. Los datos de inicio de sesión solo se rellenan en el sitio exacto y tras tu confirmación. [Browser Workbench](../docs/browser-workbench.md) |
| **Bots que trabajan cuando tú no** | Bots con memoria, modelo y horario propios, a los que puedes llegar por Telegram, Slack, Discord, WhatsApp y más. [Bots](../docs/bots-and-conversations.md) · [Canales](../docs/channels.md) |
| **Una memoria que puedes abrir y editar** | Lo que CoWork sabe de ti es markdown sin formato en una carpeta git local: léelo, cámbialo, sincronízalo o bórralo. [Memoria](../docs/features.md#persistent-memory-system) |
| **El modelo que elijas, cámbialo cuando quieras** | Inicio de sesión con OpenRouter y modelos gratuitos, inicio de sesión con ChatGPT, Ollama o LM Studio locales, o claves de API de Claude, OpenAI, Gemini, Groq y más, por conversación. [Modelos y acceso](../docs/providers.md) |
| **Seguridad preparada para la poscuántica** | Las conexiones con Claude, OpenAI, Gemini, OpenRouter y Groq ya usan intercambio de claves híbrido poscuántico, que protege el tráfico que se capture hoy frente a futuros intentos de descifrado con ordenadores cuánticos. Los secretos guardados se cifran con AES-256, los túneles SSH rechazan servidores en los que no hayas indicado que confías, y la comprobación de actualizaciones está diseñada para una firma clásica más una poscuántica (aún no activada). [Lo que cubre hoy](../docs/security-guide.md#post-quantum-readiness) |

## ¿Por qué CoWork OS?

| Si usas… | Tal vez elijas CoWork OS cuando quieras… |
| --- | --- |
| Un agente de terminal (Hermes Agent, OpenClaw, Claude Code) | El mismo tipo de agente en una aplicación de escritorio, con aprobaciones que puedes ver, archivos que se abren junto al chat y una memoria que puedes leer. CoWork puede importar una configuración de Hermes u OpenClaw. |
| Un asistente de escritorio alojado (ChatGPT, Claude Cowork) | Una aplicación de código abierto donde eliges el modelo, ejecutas modelos locales y mantienes tu espacio de trabajo, tu memoria y tu historial en tu ordenador. |
| Un agente de programación (Cursor, Codex) | Un solo espacio de trabajo para el código y todo lo que lo rodea: documentos, bandeja de entrada, navegador, bots y horarios. |

La tabla explica en qué casos puede encajar cada herramienta; no es una clasificación. Consulta la [comparativa de CoWork OS](../docs/comparisons/index.md) para conocer los puntos fuertes de cada producto y las fuentes de cada comparativa.

## Instalación

**macOS** (Apple Silicon, macOS 13 o posterior). Sin diálogo de Gatekeeper:

```bash
curl -fsSL https://coworkosapp.com/install.sh | bash
```

**Windows** (64 bits), en PowerShell. Sin aviso de SmartScreen:

```powershell
irm https://coworkosapp.com/install.ps1 | iex
```

**Cualquier plataforma con Node.js 24**, incluidos Mac con Intel. Instala la aplicación de escritorio y la CLI `cowork`:

```bash
npm install -g cowork-os
```

Servidores Linux: usa el [paquete del servidor sin interfaz gráfica](../docs/vps-linux.md). Vuelve a ejecutar el mismo comando para actualizar.

<details>
<summary>¿Problemas para instalar? Usa el DMG o el EXE</summary>

Descarga el instalador desde [GitHub Releases](https://github.com/CoWork-OS/CoWork-OS/releases/latest). Las versiones no están notarizadas por Apple ni firmadas digitalmente para Windows, así que una descarga desde el navegador necesita un paso extra la primera vez:

- **DMG de macOS:** arrastra CoWork OS a Aplicaciones y ábrelo. Cuando macOS diga que no se pudo abrir, haz clic en **Hecho** y ve a **Configuración del sistema > Privacidad y seguridad**, y haz clic en **Abrir de todas formas**. Capturas paso a paso: [Instalación en macOS](../docs/macos-installation.md).
- **EXE de Windows:** cuando SmartScreen muestre **Windows protegió tu PC**, haz clic en **Más información > Ejecutar de todas formas**. Sumas de verificación y notas sobre antivirus: [Instalación en Windows](../docs/windows-installation.md).
- **macOS 12 Monterey:** `0.5.51` es la última versión compatible: `npm install -g cowork-os@0.5.51`.

</details>

## Primeros pasos

1. **Abre CoWork OS.** En macOS, el primer arranque puede pedir acceso al elemento del llavero `cowork-os Safe Storage`; haz clic en **Permitir siempre**.
2. **Elige un modelo.** Selecciona **Continue with OpenRouter** para usar modelos gratuitos sin copiar ninguna clave de API (desde 0.5.61), inicia sesión con ChatGPT, usa un modelo local de Ollama detectado o pega una clave de API. Las opciones gratuitas están marcadas y puedes cambiar de modelo en cualquier momento.
3. **Describe una tarea**, por ejemplo «haz una hoja de cálculo con mis diez últimas facturas de ~/Downloads», o elige una de la galería de casos de uso.
4. **Observa y aprueba.** La línea de tiempo muestra cada paso. El trabajo dentro del espacio de trabajo se ejecuta por su cuenta; todo lo que envía, accede a la red, usa credenciales o sale del espacio de trabajo espera tu respuesta.

Desde la terminal: `cowork` abre la interfaz de terminal y `cowork run "who are you?"` ejecuta una tarea puntual con el mismo perfil local. [Getting Started](../docs/getting-started.md) · [CoWork CLI](../docs/cli.md)

## Migrar desde Hermes u OpenClaw

Trae contigo tu configuración de Hermes Agent u OpenClaw (desde 0.5.61). CoWork lee `~/.hermes` o `~/.openclaw` sin modificarlos y muestra lo que importaría antes de escribir nada: la persona, la memoria, tus propias skills, la elección de modelo, los bots de chat y sus listas de permitidos, y las tareas programadas. Las claves de API y los tokens de los bots solo se transfieren si lo pides, y van al almacenamiento cifrado del sistema operativo.

```bash
cowork import --from hermes --dry-run
cowork import --from hermes
```

Usa `--from openclaw` para OpenClaw, `--from claude-code` o `--from cursor` para las instrucciones, skills, servidores MCP y comandos permitidos de tus herramientas de programación, o **Settings > Import** en la aplicación. El asistente inicial también ofrece esta opción si detecta alguna de esas herramientas. Puedes seguir usando tu instalación de Hermes y encomendarle tareas desde CoWork a través de ACP. Guías: [Migrar desde Hermes](../docs/migrating-from-hermes.md) · [Migrar desde OpenClaw](../docs/migrating-from-openclaw.md) · [Importar desde Claude Code y Cursor](../docs/migrating-from-claude-code-and-cursor.md)

## Documentación

La documentación enlazada está en inglés.

| | |
| --- | --- |
| [Getting Started](../docs/getting-started.md) | Instalación, primer modelo, primera tarea |
| [Feature Tour](../docs/feature-tour.md) | Por qué CoWork OS, cómo se ejecuta una tarea y el inventario completo de funciones |
| [Features](../docs/features.md) | Referencia de funciones por categorías |
| [Models & Access](../docs/providers.md) | Rutas de proveedores, inicios de sesión, modelos locales, alternativas |
| [Migrating from Hermes](../docs/migrating-from-hermes.md) · [OpenClaw](../docs/migrating-from-openclaw.md) · [Claude Code and Cursor](../docs/migrating-from-claude-code-and-cursor.md) | Importa persona, memoria, skills, servidores MCP, bots y horarios |
| [Access Profiles](../docs/access-profiles.md) | Aprobaciones, sandbox, políticas de red y de sistema de archivos |
| [Security Guide](../docs/security-guide.md) | Modelo de amenazas, medidas de protección, sandbox, almacenamiento de credenciales, estado poscuántico |
| [Self-Hosting](../docs/self-hosting.md) | Servidor Linux, Docker y acceso remoto |
| [Development](../docs/development.md) | Compilar desde el código fuente y ejecutar las pruebas |
| [All docs](../docs/index.md) · [Changelog](../CHANGELOG.md) · [Release Notes 0.5.63](../docs/release-notes-0.5.63.md) | |

## Comunidad

- **Chat:** [Discord](https://discord.gg/UjykKwjhRC): #help para preguntas, #show-and-tell para lo que hayas creado y #contributors para trabajar en CoWork OS
- **Novedades y actualizaciones:** [@Cowork_os en X](https://x.com/Cowork_os)
- **Preguntas e ideas:** [GitHub Discussions](https://github.com/CoWork-OS/CoWork-OS/discussions)
- **Errores y peticiones:** [Issues](https://github.com/CoWork-OS/CoWork-OS/issues). Respondemos en un día.
- **Contribuir:** empieza con una [good first issue](https://github.com/CoWork-OS/CoWork-OS/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22) y lee [CONTRIBUTING.md](../CONTRIBUTING.md).
- **¿Lees chino?** [`i18n/README.zh-CN.md`](README.zh-CN.md) necesita la revisión de un hablante nativo: mira [#635](https://github.com/CoWork-OS/CoWork-OS/issues/635).
- **Informes de seguridad:** [SECURITY.md](../SECURITY.md)

### Señales de adopción pública

Consulta las [cifras actualizadas de adopción](../docs/public-adoption-stats.md). Proceden de GitHub y npm; no son cifras de usuarios activos ni de telemetría de la aplicación.

## Licencia

Licencia MIT. Consulta [LICENSE](../LICENSE).

---

<sub>«Cowork» es un nombre de producto de Anthropic. CoWork OS es un proyecto independiente de código abierto y no está afiliado a Anthropic, ni cuenta con su respaldo o patrocinio. Si el titular de los derechos lo solicita, actualizaremos el nombre y la imagen de marca.</sub>
