/**
 * Catálogo en español de España (es-ES) para la interfaz nativa de escritorio
 * emitida por el proceso principal: menú de aplicación, bandeja, entrada
 * rápida, menús del navegador, diálogos y notificaciones.
 *
 * Módulo plano: un único literal de objeto de valores string con `as const`.
 * Mismas claves y mismos nombres de parámetros que el catálogo inglés
 * (`./en`); la API inserta los valores de forma literal. Unicode NFC.
 *
 * Criterio de traducción: solo texto visible para la persona usuaria. Los
 * datos del usuario, identificadores, nombres de canales y perfiles, URLs y
 * mensajes externos conservan su forma original. «Chronicle», «CoWork OS»,
 * «Keychain» y «Endpoint» se mantienen como nombres propios/técnicos, igual
 * que en el catálogo del renderer.
 */
export default {
  // Menú de aplicación (barra de menús de macOS). Los ítems con `role` los
  // localiza el propio macOS.
  "menu.app.checkForUpdates": "Buscar actualizaciones...",
  "menu.app.settings": "Ajustes...",
  "menu.file": "Archivo",
  "menu.file.newTask": "Nueva tarea",
  "menu.edit": "Edición",
  "menu.view": "Visualización",
  "menu.window": "Ventana",
  "menu.help.github": "CoWork OS en GitHub",

  // Menú de la bandeja y línea de estado.
  "tray.quickTask": "Tarea rápida...",
  "tray.newTask": "Nueva tarea...",
  "tray.workspaces": "Espacios de trabajo",
  "tray.noWorkspaces": "No hay espacios de trabajo",
  "tray.channels": "Canales",
  "tray.noChannels": "No hay canales configurados",
  "tray.hideWindow": "Ocultar ventana",
  "tray.showWindow": "Mostrar ventana",
  "tray.settings": "Ajustes...",
  "tray.about": "Acerca de CoWork OS",
  "tray.checkForUpdates": "Buscar actualizaciones...",
  "tray.quit": "Salir de CoWork OS",
  "tray.status.working.one": "Trabajando en {count} tarea",
  "tray.status.working.many": "Trabajando en {count} tareas",
  "tray.status.channelsConnected.one": "{count} canal conectado",
  "tray.status.channelsConnected.many": "{count} canales conectados",
  "tray.status.chroniclePausedPrefix": "Chronicle en pausa • ",
  "tray.status.chroniclePaused": "Chronicle en pausa",
  "tray.status.ready": "Listo",
  "tray.chronicle.resume": "Reanudar Chronicle",
  "tray.chronicle.pause": "Pausar Chronicle",
  "tray.liveSession.title": "Sesión en directo",
  "tray.liveSession.unavailable": "La sesión en directo no está disponible en esta versión.",

  // Ventana de entrada rápida (cuadro de tarea rápida flotante).
  "quickInput.windowTitle": "Tarea rápida",
  "quickInput.close": "Cerrar",
  "quickInput.copyResponse": "Copiar respuesta",
  "quickInput.openInMain": "Abrir en la app principal",
  "quickInput.newTask": "Nueva tarea",
  "quickInput.send": "Enviar",
  "quickInput.placeholder": "Pregunta lo que sea...",
  "quickInput.processing": "Procesando...",
  "quickInput.thinking": "Pensando",
  "quickInput.you": "Tú:",
  "quickInput.step": "**Paso {id}:**",
  "quickInput.plan": "**Plan:**",
  "quickInput.createTaskFailed": "No se pudo crear la tarea: {error}",
  "quickInput.unknownError": "Error desconocido",

  // Menú contextual de páginas del navegador integrado.
  "browser.context.noSpellingSuggestions": "No hay sugerencias ortográficas",
  "browser.context.addToDictionary": "Añadir al diccionario",
  "browser.context.openLinkInNewTab": "Abrir enlace en una pestaña nueva",
  "browser.context.openLinkInBackgroundTab": "Abrir enlace en segundo plano",
  "browser.context.openLinkInBrowser": "Abrir enlace en el navegador",
  "browser.context.copyLinkAddress": "Copiar la dirección del enlace",
  "browser.context.copyImage": "Copiar imagen",
  "browser.context.copyImageAddress": "Copiar la dirección de la imagen",
  "browser.context.openImageInNewTab": "Abrir imagen en una pestaña nueva",
  "browser.context.saveImageToWorkspace": "Guardar imagen en el espacio de trabajo",
  "browser.context.undo": "Deshacer",
  "browser.context.redo": "Rehacer",
  "browser.context.cut": "Cortar",
  "browser.context.copy": "Copiar",
  "browser.context.paste": "Pegar",
  "browser.context.selectAll": "Seleccionar todo",
  "browser.context.theWeb": "la web",
  "browser.context.searchFor": 'Buscar "{text}" en {engine}',
  "browser.context.askCowork": "Preguntar a CoWork sobre esto",
  "browser.context.back": "Atrás",
  "browser.context.forward": "Adelante",
  "browser.context.reload": "Recargar",
  "browser.context.annotate": "Anotar este elemento",
  "browser.context.screenshot": "Hacer captura de pantalla",
  "browser.context.inspectElement": "Inspeccionar elemento",

  // Menú de la barra de herramientas del navegador integrado.
  "browser.toolbar.annotateScreenshot": "Anotar captura de pantalla",
  "browser.toolbar.saveScreenshot": "Guardar captura de pantalla",
  "browser.toolbar.openInSystemBrowser": "Abrir en el navegador del sistema",
  "browser.toolbar.appearance": "Apariencia",
  "browser.toolbar.matchApp": "Igual que la app",
  "browser.toolbar.light": "Claro",
  "browser.toolbar.dark": "Oscuro",
  "browser.toolbar.pageSize": "Tamaño de página",
  "browser.toolbar.fitToPanel": "Ajustar al panel",
  "browser.toolbar.elementOutlines": "Contornos de elementos",
  "browser.toolbar.diagnostics": "Diagnósticos",

  // Notificaciones de escritorio propias de la app.
  "notifications.completion.finished": "Finalizada",
  "notifications.completion.done": "La tarea ha terminado.",
  "notifications.cron.scheduledTask": "Tarea programada",
  // Etiquetas de resultado de ejecución, indexadas por su forma inglesa en
  // `../outcome-copy`.
  "notifications.outcome.stopping": "Deteniendo",
  "notifications.outcome.cancelled": "Cancelada",
  "notifications.outcome.failed": "Fallida",
  "notifications.outcome.interrupted": "Interrumpida",
  "notifications.outcome.needsAttention": "Necesita atención",
  "notifications.outcome.verifying": "Verificando",
  "notifications.outcome.waiting": "En espera",
  "notifications.outcome.inProgress": "En curso",
  "notifications.outcome.verificationFailed": "Verificación fallida",
  "notifications.outcome.verificationUnavailable": "Verificación no disponible",
  "notifications.outcome.partlyDone": "Parcialmente completada",
  "notifications.outcome.completed": "Completada",
  "notifications.outcome.unverified": "Sin verificar",
  "notifications.outcome.unknown": "Resultado desconocido",
  // Orientación posterior al resultado, indexada por su forma inglesa en
  // `../outcome-copy`.
  "notifications.followUp.legacy": "Revisa este resultado antiguo antes de fiarte de él.",
  "notifications.followUp.reconcile":
    "Comprueba si el cambio surtió efecto antes de intentarlo de nuevo.",
  "notifications.followUp.retryVerification": "Revisa las pruebas y repite la verificación.",
  "notifications.followUp.resume": "Revisa el último paso antes de reanudar.",
  "notifications.followUp.pendingApproval": "Revisa la aprobación pendiente.",
  "notifications.followUp.respond": "Responde en la tarea para continuar.",
  "notifications.followUp.recordedChange":
    "Se registró un cambio antes de que se detuviera la tarea. Revísalo y envía un seguimiento para el trabajo restante.",
  "notifications.followUp.approvalClosed":
    "La aprobación está cerrada. Revisa la solicitud antes de empezar de nuevo.",
  "notifications.followUp.reviewWhatHappened": "Revisa lo que pasó antes de continuar.",
  "notifications.followUp.providerRefusal": "Revisa la respuesta del modelo antes de continuar.",
  "notifications.followUp.providerEmpty":
    "El modelo no devolvió ninguna respuesta. Revisa el último paso.",
  "notifications.followUp.providerMalformed":
    "El modelo devolvió una respuesta no válida. Revisa el último paso.",
  "notifications.followUp.providerTransport":
    "Falló la conexión con el proveedor. Revisa el último paso antes de reintentar.",
  "notifications.followUp.contractUnmet":
    "No se confirmó el cambio obligatorio. Revisa el destino antes de reintentar.",
  "notifications.followUp.budgetExhausted":
    "La ejecución llegó a su límite. Revisa el trabajo disponible antes de continuar.",
  "notifications.followUp.providerQuota":
    "Comprueba el límite de uso del proveedor del modelo antes de reintentar.",
  "notifications.followUp.dependencyUnavailable":
    "Revisa la dependencia no disponible antes de reintentar.",
  "notifications.followUp.missingRequirements": "Revisa los requisitos que faltan.",
  "notifications.followUp.outstandingVerification":
    "Revisa las comprobaciones de verificación pendientes.",
  "notifications.followUp.availableWork": "Revisa el trabajo disponible y los pasos restantes.",
  "notifications.followUp.taskDetails": "Revisa la tarea para ver los detalles.",

  // Diálogos nativos mostrados por el proceso principal.
  "dialog.quit.buttonQuit": "Salir",
  "dialog.quit.buttonCancel": "Cancelar",
  "dialog.quit.message": "¿Salir de CoWork OS mientras está trabajando?",
  "dialog.quit.detail.one":
    "1 tarea sigue en ejecución y se detendrá. Puedes desactivar esta pregunta en Ajustes > Sistema y seguridad.",
  "dialog.quit.detail.many":
    "{count} tareas siguen en ejecución y se detendrán. Puedes desactivar esta pregunta en Ajustes > Sistema y seguridad.",
  "dialog.leaveSite.message": "¿Salir del sitio?",
  "dialog.leaveSite.detail": "Es posible que los cambios que hiciste no se guarden.",
  "dialog.leaveSite.closeTab": "Cerrar pestaña",
  "dialog.leaveSite.leave": "Salir",
  "dialog.leaveSite.stay": "Permanecer",
  "dialog.page.ok": "OK",
  "dialog.page.cancel": "Cancelar",
  "dialog.page.pageSays": "Esta página dice",
  "dialog.page.hostSays": "{host} dice",
  "dialog.mcpInstall.title": "Confirmar la instalación del servidor MCP",
  "dialog.mcpInstall.message": '¿Instalar "{name}" desde el registro en línea?',
  "dialog.mcpInstall.publisher": "Editor: {publisher}",
  "dialog.mcpInstall.unknownPublisher": "desconocido",
  "dialog.mcpInstall.transport": "Transporte: {transport}",
  "dialog.mcpInstall.cancel": "Cancelar",
  "dialog.mcpInstall.installAndRun": "Instalar y ejecutar",
  "dialog.mcpInstall.commandThatWillRun": "Comando que se ejecutará:",
  "dialog.mcpInstall.endpoint": "Endpoint:",
  "dialog.mcpInstall.envVarsSet": "Variables de entorno establecidas:",
  "dialog.mcpInstall.registryWarning":
    "Este comando procede del registro MCP en línea, no de CoWork OS, y se ejecutará con los mismos privilegios que la app.",
  "dialog.keychainMismatch.title": "No se pueden guardar los ajustes",
  "dialog.keychainMismatch.message":
    'CoWork OS no puede usar la clave del llavero que cifró tus ajustes, así que los cambios no se guardarán para evitar perderlos. Permite a CoWork OS acceder a "CoWork OS Safe Storage" en Acceso a Llaveros y reinicia la app. Para empezar de nuevo con la clave actual, reinicia con COWORK_ACCEPT_NEW_KEYCHAIN_KEY=1; los ajustes ilegibles se archivan, no se eliminan.',
  "dialog.profileError.title": "CoWork OS no puede abrir este perfil",
  "dialog.dreamReview.title.one": "Memoria: 1 cambio que revisar",
  "dialog.dreamReview.title.many": "Memoria: {count} cambios que revisar",
  "dialog.dreamReview.messageFallback":
    "Soñar sugirió cambios en tu carpeta de memoria. Acéptalos o recházalos en Ajustes > Memoria > Revisión.",
  "dialog.migration.title": "Configuración migrada",
  "dialog.migration.message": "Tus credenciales de API se han migrado",
  "dialog.migration.detailIntro":
    "Las siguientes credenciales se migraron de tu archivo .env al almacenamiento seguro de Ajustes:",
  "dialog.migration.detailRenamed":
    "Tu archivo .env se ha renombrado a .env.migrated. Puedes eliminarlo con seguridad después de comprobar que tus ajustes funcionan correctamente.",
  "dialog.migration.detailReview":
    "Abre Ajustes (icono de engranaje) para revisar tu configuración.",
  "dialog.migration.ok": "OK",
  "dialog.keyRotation.createKey": "Crear nueva clave",
  "dialog.keyRotation.cancel": "Cancelar",
  "dialog.keyRotation.message": "¿Crear una nueva clave de identidad de agente?",
  "dialog.keyRotation.detail":
    "Los sitios verifican las firmas de CoWork con la clave de tu directorio publicado. Publica el nuevo directorio antes de que los sitios vean la nueva clave; la clave anterior sigue apareciendo durante 7 días.",
  "dialog.credentialFill.code": "¿Rellenar un código de verificación?",
  "dialog.credentialFill.payment": "¿Rellenar esta tarjeta de pago?",
  "dialog.credentialFill.address": "¿Rellenar esta dirección guardada?",
  "dialog.credentialFill.login": "¿Rellenar este inicio de sesión guardado?",
  "dialog.credentialFill.detailDestination": "Destino: {origin}",
  "dialog.credentialFill.detailItem": "Elemento guardado: {label}",
  "dialog.credentialFill.detailPayment":
    "Solo introduce los datos de la tarjeta. No aprueba realizar un pedido.",
  "dialog.credentialFill.detailFields": "Los campos guardados solo se introducirán en este sitio.",
  "dialog.credentialFill.fill": "Rellenar",
  "dialog.credentialFill.cancel": "Cancelar",
  "dialog.credentialFill.touchIdCode": "rellenar un código de verificación en {host}",
  "dialog.credentialFill.touchIdLogin": "rellenar un inicio de sesión en {host}",
  "dialog.pickPasswordExport": "Elegir una exportación de contraseñas",
  "dialog.pickCookiesFile": "Elegir un archivo cookies.txt",
  "dialog.selectWorkspaceFolder": "Seleccionar carpeta de espacio de trabajo",
  "dialog.selectFilesToUpload": "Seleccionar archivos para subir",
  "dialog.confirmCancel": "Cancelar",
} as const;
