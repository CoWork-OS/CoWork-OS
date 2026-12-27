export default {
  "settings.pulse.never": "Nunca",
  "settings.pulse.loading": "Cargando CoWork Pulse…",
  "settings.pulse.outcomeSent": "Enviado. El colector acusó recibo del registro de este día.",
  "settings.pulse.outcomeAlreadySent": "Este día ya fue acusado de recibo; no se volvió a enviar.",
  "settings.pulse.outcomeNoEligibleDay":
    "Nada que enviar todavía: no hay ningún día UTC totalmente consentido esperando.",
  "settings.pulse.outcomeCancelledByStateChange":
    "No enviado: los ajustes de Pulse cambiaron durante el envío.",
  "settings.pulse.previewQueued":
    "En cola para {day}: este payload exacto se intentará a continuación, siempre que Pulse siga activado.",
  "settings.pulse.previewCandidate":
    "Estimación para {day}. Todavía no se ha encolado nada; el registro final se construye cuando se envía.",
  "settings.pulse.previewAlreadySent":
    "El registro de {day} fue acusado de recibo en {acknowledgedAt}. Send now no lo reenviará.",
  "settings.pulse.previewIneligibleDeletionPending":
    "No se puede enviar nada: los informes están desactivados y la eliminación remota está pendiente.",
  "settings.pulse.previewIneligibleDisabled": "Nada. Pulse está desactivado.",
  "settings.pulse.previewIneligibleFrom":
    "Todavía nada. Solo se envían días UTC totalmente consentidos; el primero es {eligibleFrom}.",
  "settings.pulse.previewIneligibleGeneric":
    "Todavía nada. Solo se envían días UTC totalmente consentidos.",
  "settings.pulse.errorDeletionPending":
    "La eliminación remota sigue pendiente. Reintenta la eliminación antes de optar por participar o rotar el ID.",
  "settings.pulse.errorSettingsWriteRefused":
    "CoWork no puede guardar los ajustes ahora porque la clave del llavero del sistema cambió. No se cambió nada; resuelve el aviso del llavero e inténtalo de nuevo.",
  "settings.pulse.errorOperationFailed": "Error en la operación de Pulse",
  "settings.pulse.sendFailed": "Error en el envío ({error}); se reintentará.",
  "settings.pulse.unknownError": "error desconocido",
  "settings.pulse.heading": "CoWork Pulse",
  "settings.pulse.description1":
    "Ayúdanos a entender si las instalaciones alcanzan valor y vuelven al trabajo útil. Pulse está desactivado de forma predeterminada y mantiene un registro agregado diario sin contenido por cada día UTC totalmente consentido; las solicitudes fallidas o no confirmadas pueden reintentarse con el mismo registro.",
  "settings.pulse.description2":
    "Nunca envía prompts, respuestas, nombres o contenidos de archivos, comandos, URL, ID de espacio de trabajo o de tarea, nombres de herramientas personalizadas, rutas de modelo/proveedor, datos de cuenta, nombres de host ni errores sin procesar.",
  "settings.pulse.description3":
    "Aparte, las comprobaciones automáticas de actualizaciones pueden preguntar primero al endpoint de actualización de CoWork, enviando solo tu versión, familia de sistema operativo, familia de CPU y superficie de la aplicación, sin ID de Pulse. La comprobación manual va directamente a GitHub.",
  "settings.pulse.retryRemoteDeletion": "Reintentar eliminación remota",
  "settings.pulse.turnOffPulse": "Desactivar Pulse",
  "settings.pulse.optInToPulse": "Optar por Pulse",
  "settings.pulse.sendNow": "Enviar ahora",
  "settings.pulse.noEligibleDayTitle": "No hay ningún día elegible esperando para ser enviado",
  "settings.pulse.whatWouldBeSentHeading": "Qué se enviaría",
  "settings.pulse.deletionCredentialHint":
    "La credencial de eliminación está cifrada localmente y nunca se muestra aquí.",
  "settings.pulse.statusHeading": "Estado y control",
  "settings.pulse.consent": "Consentimiento:",
  "settings.pulse.lastSent": "Último envío:",
  "settings.pulse.lastError": "Último error:",
  "settings.pulse.none": "Ninguno",
  "settings.pulse.installationId": "ID de instalación:",
  "settings.pulse.createdOnlyAfterOptIn": "Se crea solo después de optar por participar",
  "settings.pulse.collector": "Colector:",
  "settings.pulse.rotateIdConfirm":
    "¿Rotar este ID de instalación? Los datos existentes del servidor no se eliminarán.",
  "settings.pulse.rotateId": "Rotar ID de instalación",
  "settings.pulse.deleteRemoteDataConfirm":
    "¿Desactivar Pulse y pedir al servidor que elimine los datos de Pulse de esta instalación? Los informes se detienen inmediatamente; la eliminación solo se confirma cuando el servidor la acusa de recibo.",
  "settings.pulse.deleteRemoteData": "Eliminar datos remotos de Pulse",
  "settings.pulse.deletionPendingMessage":
    "Informes desactivados; eliminación pendiente. El colector no ha confirmado la eliminación. Reintenta cuando estés en línea; volver a optar está bloqueado hasta que se confirme la eliminación.",
  "settings.pulse.deletionPendingMessageWithCode":
    "Informes desactivados; eliminación pendiente. El colector no ha confirmado la eliminación ({errorCode}). Reintenta cuando estés en línea; volver a optar está bloqueado hasta que se confirme la eliminación.",
  "settings.pulse.prompt.dialogLabel": "Ayuda a mejorar CoWork",
  "settings.pulse.prompt.title":
    "Bien, tu primera tarea ha terminado. ¿Quieres ayudar a mejorar CoWork?",
  "settings.pulse.prompt.description":
    "Comparte recuentos diarios sin contenido (tareas iniciadas y completadas, categorías de herramientas, errores). Nunca prompts, respuestas, archivos, comandos, URL ni datos de cuenta. Puedes cambiarlo en cualquier momento en Ajustes → CoWork Pulse.",
  "settings.pulse.prompt.decline": "No, gracias",
  "settings.pulse.prompt.accept": "Compartir recuentos",
  "settings.channels.common.goToPortal": "Ve a {portal}",
  "settings.channels.imessage.openDiskSettings": "Abre {path}",
  "settings.channels.imessage.diskSettingsPath":
    "Ajustes del Sistema → Privacidad y seguridad → Acceso total al disco",
  "settings.channels.imessage.enableDiskAccess":
    "Activa el acceso para {terminal} (o para CoWork OS si lo ejecutas como aplicación)",
  "settings.channels.common.rawStatus.connected": "conectado",
  "settings.channels.common.rawStatus.connecting": "conectando",
  "settings.channels.common.rawStatus.disconnected": "desconectado",
  "settings.channels.common.rawStatus.error": "error",
  "settings.channels.whatsapp.connectionNeedsAttention":
    "La conexión de WhatsApp requiere atención. Comprueba el estado del canal en el host.",
  "settings.channels.common.connectedAs": "Conectado como {username}",
  "settings.channels.telegram.connectedAs": "✓ Conectado como @{username}",
  "settings.channels.bluebubbles.connectedToChecked": "✓ Conectado a {username}",
  "settings.channels.slack.confirmRemove": "¿Eliminar el espacio de trabajo de Slack «{name}»?",
  "settings.channels.imessage.ambientModeLogOnly": "Modo pasivo (solo registro)",
  "settings.channels.common.statusConnectedMarked": "● Conectado",
  "settings.channels.common.statusConnectingMarked": "○ Conectando...",
  "settings.channels.common.statusDisconnectedMarked": "○ Desconectado",
  "settings.channels.common.statusErrorMarked": "● Error",
  "settings.channels.panel.description": "Configura otras plataformas de mensajería",
  "settings.channels.email.checklistPermissions":
    "En API permissions, concede el permiso delegado {permission} de Microsoft Graph.",
  "settings.channels.agentmail.loadingSettings": "Cargando ajustes de AgentMail...",
  "settings.channels.agentmail.description":
    "Compatibilidad nativa de AgentMail con pods de espacios de trabajo, aprovisionamiento de bandejas de entrada, dominios, listas, claves de API con ámbito de bandeja de entrada, sincronización REST y transmisión de eventos en tiempo real.",
  "settings.channels.agentmail.addApiKeyHint":
    "Añade la clave de API de tu organización y guarda para cargar pods, listas y claves de bandejas de entrada.",
  "settings.channels.agentmail.connectionSummary": "Conectado. {pods}, {inboxes}.",
  "settings.channels.agentmail.connectionFailedDetail": "Error de conexión: {error}",
  "settings.channels.agentmail.unknownError": "Error desconocido",
  "settings.channels.agentmail.podOne": "pod",
  "settings.channels.agentmail.podMany": "pods",
  "settings.channels.agentmail.inboxOne": "bandeja de entrada",
  "settings.channels.agentmail.inboxMany": "bandejas de entrada",
  "settings.channels.agentmail.newInboxKeyLabel": "Nueva clave de bandeja de entrada:",
  "settings.channels.agentmail.shownOnceOnly": "(se muestra solo una vez)",
  "settings.channels.agentmail.enableAgentMail": "Activar AgentMail",
  "settings.channels.agentmail.enableRealtimeSync":
    "Activar sincronización WebSocket en tiempo real",
  "settings.channels.agentmail.orgApiKey": "Clave de API de la organización",
  "settings.channels.agentmail.webSocketUrl": "URL de WebSocket",
  "settings.channels.agentmail.timeoutMs": "Tiempo de espera (ms)",
  "settings.channels.agentmail.notConnected": "No conectado",
  "settings.channels.agentmail.realtimeLabel": "Tiempo real:",
  "settings.channels.agentmail.disconnectedFallback": "desconectado",
  "settings.channels.agentmail.lastEventLabel": "Último evento:",
  "settings.channels.agentmail.never": "Nunca",
  "settings.channels.agentmail.workspacePodHeading": "Pod del espacio de trabajo",
  "settings.channels.agentmail.refreshing": "Actualizando...",
  "settings.channels.agentmail.refreshWorkspace": "Actualizar espacio de trabajo",
  "settings.channels.agentmail.workspace": "Espacio de trabajo",
  "settings.channels.agentmail.boundPod": "Pod vinculado",
  "settings.channels.agentmail.notBound": "Sin vincular",
  "settings.channels.agentmail.bindExistingPod": "Vincular pod existente",
  "settings.channels.agentmail.selectPod": "Selecciona un pod...",
  "settings.channels.agentmail.addApiKeyToListPods": "Añade una clave de API para listar pods",
  "settings.channels.agentmail.newPodName": "Nombre del nuevo pod",
  "settings.channels.agentmail.newPodNamePlaceholder": "Espacio de trabajo de Acme",
  "settings.channels.agentmail.binding": "Vinculando...",
  "settings.channels.agentmail.bindPod": "Vincular pod",
  "settings.channels.agentmail.creating": "Creando...",
  "settings.channels.agentmail.createPod": "Crear pod",
  "settings.channels.agentmail.inboxesHeading": "Bandejas de entrada",
  "settings.channels.agentmail.inboxesDescription":
    "Inbox Agent muestra la insignia del proveedor {provider} en los hilos de estas bandejas de entrada.",
  "settings.channels.agentmail.username": "Usuario",
  "settings.channels.agentmail.domain": "Dominio",
  "settings.channels.agentmail.displayName": "Nombre visible",
  "settings.channels.agentmail.displayNamePlaceholder": "Soporte",
  "settings.channels.agentmail.createInbox": "Crear bandeja de entrada",
  "settings.channels.agentmail.rename": "Renombrar",
  "settings.channels.agentmail.selected": "Seleccionada",
  "settings.channels.agentmail.manage": "Gestionar",
  "settings.channels.agentmail.noInboxes":
    "Aún no hay bandejas de entrada para este pod del espacio de trabajo.",
  "settings.channels.agentmail.domainsHeading": "Dominios",
  "settings.channels.agentmail.feedbackEnabled": "Feedback activado",
  "settings.channels.agentmail.createDomain": "Crear dominio",
  "settings.channels.agentmail.unknownStatus": "desconocido",
  "settings.channels.agentmail.verify": "Verificar",
  "settings.channels.agentmail.noDomains": "Aún no hay dominios personalizados.",
  "settings.channels.agentmail.listsAndKeysHeading": "Listas y claves de bandejas de entrada",
  "settings.channels.agentmail.inboxScope": "Ámbito de bandeja de entrada",
  "settings.channels.agentmail.organizationScope": "Ámbito de la organización",
  "settings.channels.agentmail.direction": "Dirección",
  "settings.channels.agentmail.receive": "Recibir",
  "settings.channels.agentmail.reply": "Responder",
  "settings.channels.agentmail.send": "Enviar",
  "settings.channels.agentmail.type": "Tipo",
  "settings.channels.agentmail.allow": "Permitir",
  "settings.channels.agentmail.block": "Bloquear",
  "settings.channels.agentmail.entry": "Entrada",
  "settings.channels.agentmail.entryPlaceholder": "vip@example.com o example.com",
  "settings.channels.agentmail.reason": "Motivo",
  "settings.channels.agentmail.optionalPlaceholder": "Opcional",
  "settings.channels.agentmail.addListEntry": "Añadir entrada a la lista",
  "settings.channels.agentmail.noListEntries": "No hay entradas de lista para este ámbito.",
  "settings.channels.agentmail.addApiKeyToManageLists":
    "Añade tu clave de API para gestionar listas de permitidos y bloqueados.",
  "settings.channels.agentmail.newInboxApiKeyName":
    "Nombre de la nueva clave de API de bandeja de entrada",
  "settings.channels.agentmail.createInboxApiKey": "Crear clave de API de bandeja de entrada",
  "settings.channels.agentmail.noInboxApiKeys":
    "No hay claves de API con ámbito de bandeja de entrada para la bandeja seleccionada.",
  "settings.channels.agentmail.addApiKeyToManageInboxKeys":
    "Añade tu clave de API para gestionar claves de bandejas de entrada.",
  "settings.channels.agentmail.confirmDeleteInbox": "¿Eliminar la bandeja de entrada {name}?",
  "settings.channels.agentmail.confirmDeleteDomain": "¿Eliminar el dominio {name}?",
  "settings.channels.bluebubbles.loadingSettings": "Cargando ajustes de BlueBubbles...",
  "settings.channels.bluebubbles.description":
    "Conecta con iMessage mediante un servidor de BlueBubbles. Permite la integración con iMessage en cualquier plataforma.",
  "settings.channels.bluebubbles.channelNamePlaceholder": "iMessage mediante BlueBubbles",
  "settings.channels.bluebubbles.serverUrl": "URL del servidor",
  "settings.channels.bluebubbles.serverUrlHint":
    "URL de tu servidor de BlueBubbles (la encontrarás en los ajustes del servidor)",
  "settings.channels.bluebubbles.serverPassword": "Contraseña del servidor",
  "settings.channels.bluebubbles.serverPasswordPlaceholder":
    "Contraseña de tu servidor de BlueBubbles",
  "settings.channels.bluebubbles.serverPasswordHint":
    "La contraseña configurada en el servidor de BlueBubbles",
  "settings.channels.bluebubbles.webhookPort": "Puerto del webhook",
  "settings.channels.bluebubbles.webhookPortHint":
    "Puerto para recibir notificaciones (predeterminado: 3101)",
  "settings.channels.bluebubbles.webhookSecret": "Secreto del webhook",
  "settings.channels.bluebubbles.webhookSecretPlaceholder":
    "La contraseña del servidor de forma predeterminada",
  "settings.channels.bluebubbles.webhookSecretHint":
    "Las solicitudes de webhook entrantes deben incluir este secreto o la contraseña del servidor",
  "settings.channels.bluebubbles.allowedContacts": "Contactos permitidos",
  "settings.channels.bluebubbles.allowedContactsHint":
    "Números de teléfono o correos separados por comas (déjalo vacío para todos)",
  "settings.channels.bluebubbles.ambientMode": "Modo ambiental (solo registro)",
  "settings.channels.bluebubbles.ambientModeHint":
    'Cuando se activa, los mensajes se registran en el log local, pero solo se procesan los comandos (mensajes que empiezan por "/").',
  "settings.channels.bluebubbles.captureSelfMessages": "Capturar mensajes propios",
  "settings.channels.bluebubbles.captureSelfMessagesHint":
    "Registra en el log los mensajes enviados por tu cuenta de iMessage (como outgoing_user) para extraer mejor los seguimientos.",
  "settings.channels.bluebubbles.silentUnauthorized": "Silenciar no autorizados",
  "settings.channels.bluebubbles.silentUnauthorizedHint":
    'No envíes respuestas de "emparejamiento requerido" ni de "no autorizado" (resulta útil para la ingesta ambiental).',
  "settings.channels.bluebubbles.securityHintPairing":
    "Los usuarios deben introducir un código generado en esta aplicación para usar el bot",
  "settings.channels.bluebubbles.securityHintAllowlist":
    "Solo los contactos aprobados previamente pueden usar el bot",
  "settings.channels.bluebubbles.securityHintOpen":
    "Cualquiera que escriba al bot puede usarlo (no recomendado)",
  "settings.channels.bluebubbles.connectedTo": "Conectado a {botUsername}",
  "settings.channels.bluebubbles.adding": "Añadiendo...",
  "settings.channels.bluebubbles.addBlueBubbles": "Añadir BlueBubbles",
  "settings.channels.bluebubbles.prerequisites": "Requisitos previos",
  "settings.channels.bluebubbles.prerequisiteDownload": "Descarga e instala",
  "settings.channels.bluebubbles.prerequisiteOnMac": "en un Mac con iMessage",
  "settings.channels.bluebubbles.prerequisiteConfigure":
    "Configura el servidor y anota la URL y la contraseña",
  "settings.channels.bluebubbles.prerequisiteAccessible":
    "Asegúrate de que el servidor de BlueBubbles sea accesible desde esta máquina",
  "settings.channels.bluebubbles.features": "Funciones de BlueBubbles",
  "settings.channels.bluebubbles.featureFullIntegration":
    "Integración completa con iMessage mediante la API REST",
  "settings.channels.bluebubbles.featureSendReceive": "Envía y recibe iMessage/SMS",
  "settings.channels.bluebubbles.featureWebhooks":
    "Compatible con webhooks para notificaciones en tiempo real",
  "settings.channels.bluebubbles.featureAnyPlatform":
    "Funciona desde cualquier plataforma (no solo Mac)",
  "settings.channels.bluebubbles.featureGroupChat": "Compatibilidad con chats de grupo",
  "settings.channels.bluebubbles.statusConnecting": "Conectando...",
  "settings.channels.bluebubbles.statusError": "Error",
  "settings.channels.bluebubbles.enable": "Activar",
  "settings.channels.bluebubbles.disable": "Desactivar",
  "settings.channels.bluebubbles.test": "Probar",
  "settings.channels.bluebubbles.remove": "Eliminar",
  "settings.channels.bluebubbles.ambientInbox": "Bandeja de entrada ambiental",
  "settings.channels.bluebubbles.pairingDescription":
    "Genera un código de un solo uso para que un usuario lo introduzca en iMessage y obtenga acceso.",
  "settings.channels.bluebubbles.generating": "Generando...",
  "settings.channels.bluebubbles.generateDmCode": "Generar código de MD",
  "settings.channels.bluebubbles.contextPoliciesDescription":
    "Configura ajustes de seguridad distintos para mensajes directos y chats de grupo.",
  "settings.channels.bluebubbles.userAllowed": "Permitido",
  "settings.channels.bluebubbles.userPending": "Pendiente",
  "settings.channels.bluebubbles.revokeAllAccess": "Revocar todo el acceso",
  "settings.channels.bluebubbles.confirmRemove":
    "¿Seguro que quieres eliminar el canal de BlueBubbles?",
  "settings.channels.bluebubbles.serverUrlPasswordRequired":
    "La URL del servidor y la contraseña son obligatorios",
  "settings.channels.decision.heading": "Tarjetas de decisión",
  "settings.channels.decision.description":
    "Revisa las solicitudes de las tareas que iniciaste en este canal. Tu cuenta configurada puede aprobar una vez la solicitud mostrada o denegarla. Las solicitudes caducan a las 24 horas; las solicitudes modificadas o los archivos necesitan una nueva revisión en CoWork.",
  "settings.channels.decision.sendApprovalCards": "Enviar tarjetas de decisión de aprobación",
  "settings.channels.decision.offByDefault":
    "Desactivado de forma predeterminada. La aprobación usa los permisos existentes de este canal.",
  "settings.channels.decision.reviewHint":
    "Las solicitudes que no se pueden revisar aquí te remiten a CoWork. Una entrega interrumpida puede tener un resultado desconocido; compruébalo en CoWork antes de responder allí.",
  "settings.channels.decision.saveFailed": "No se pudieron guardar las tarjetas de decisión.",
  "settings.channels.discord.connectHeading": "Conectar bot de Discord",
  "settings.channels.discord.botName": "Nombre del bot",
  "settings.channels.discord.botNamePlaceholder": "Mi bot de CoWork",
  "settings.channels.discord.applicationId": "ID de aplicación",
  "settings.channels.discord.botToken": "Token del bot",
  "settings.channels.discord.botTokenPlaceholder": "MTIz...",
  "settings.channels.discord.guildIds": "IDs de servidor (Opcional)",
  "settings.channels.discord.securityMode": "Modo de seguridad",
  "settings.channels.discord.setupInstructions": "Instrucciones de configuración",
  "settings.channels.discord.securityModeHeading": "Modo de seguridad",
  "settings.channels.discord.generatePairingCode": "Generar código de emparejamiento de MD",
  "settings.channels.discord.authorizedUsers": "Usuarios autorizados",
  "settings.channels.discord.noUsersConnected": "Aún no hay usuarios conectados.",
  "settings.channels.discord.availableCommands": "Comandos disponibles",
  "settings.channels.email.loadingSettings": "Cargando ajustes de Email...",
  "settings.channels.email.selectProvider": "Selecciona tu proveedor de correo para empezar.",
  "settings.channels.email.providers.gmail.label": "Gmail",
  "settings.channels.email.providers.gmail.description": "Cuentas personales de Google",
  "settings.channels.email.providers.gmail.appPasswordHint":
    "Usa una contraseña de aplicación: requiere tener activada la verificación en dos pasos en tu cuenta de Google",
  "settings.channels.email.providers.microsoft365.label": "Microsoft 365",
  "settings.channels.email.providers.microsoft365.description": "Cuentas de Office 365 / trabajo",
  "settings.channels.email.providers.microsoft365.appPasswordHint":
    "Es posible que necesites una contraseña de aplicación si tu organización exige MFA",
  "settings.channels.email.providers.outlook.label": "Outlook.com",
  "settings.channels.email.providers.outlook.description": "Hotmail · Live · MSN",
  "settings.channels.email.providers.yahoo.label": "Yahoo Mail",
  "settings.channels.email.providers.yahoo.description": "Cuentas personales de Yahoo",
  "settings.channels.email.providers.yahoo.appPasswordHint":
    "Yahoo requiere una contraseña de aplicación: actívala en los ajustes de seguridad de la cuenta",
  "settings.channels.email.providers.icloud.label": "iCloud Mail",
  "settings.channels.email.providers.icloud.description": "Cuentas de Apple iCloud",
  "settings.channels.email.providers.icloud.appPasswordHint":
    "Usa una contraseña específica de aplicación generada en appleid.apple.com",
  "settings.channels.email.providers.fastmail.label": "Fastmail",
  "settings.channels.email.providers.fastmail.description": "Fastmail personal/equipo",
  "settings.channels.email.providers.fastmail.appPasswordHint":
    "Genera una contraseña de aplicación en Fastmail → Ajustes → Contraseña y seguridad",
  "settings.channels.email.providers.protonmail.label": "Proton Mail",
  "settings.channels.email.providers.protonmail.description": "Mediante Proton Mail Bridge",
  "settings.channels.email.providers.custom.label": "IMAP personalizado",
  "settings.channels.email.providers.custom.description": "Cualquier proveedor IMAP / SMTP",
  "settings.channels.email.providers.loom.label": "Protocolo LOOM",
  "settings.channels.email.providers.loom.description": "Nodo de correo nativo para agentes",
  "settings.channels.email.statusConnecting": "Conectando...",
  "settings.channels.email.statusError": "Error",
  "settings.channels.email.reauthenticate": "Volver a autenticar",
  "settings.channels.email.reauthenticating": "Volviendo a autenticar...",
  "settings.channels.email.enable": "Activar",
  "settings.channels.email.disable": "Desactivar",
  "settings.channels.email.test": "Probar",
  "settings.channels.email.remove": "Eliminar",
  "settings.channels.email.confirmRemove": "¿Seguro que quieres eliminar el canal de Email?",
  "settings.channels.email.providerSettingsAria": "Ajustes del proveedor de correo",
  "settings.channels.email.close": "Cerrar",
  "settings.channels.email.channelNamePlaceholder": "Mi bot de correo",
  "settings.channels.email.emailAddressRequired": "Dirección de correo *",
  "settings.channels.email.microsoftClientIdRequired": "ID de cliente de OAuth de Microsoft *",
  "settings.channels.email.microsoftClientIdPlaceholder":
    "ID de cliente de la aplicación de Microsoft Entra",
  "settings.channels.email.outlookOauthHint":
    "Las cuentas de Outlook.com, Hotmail, Live y MSN necesitan tu propio registro de aplicación de Microsoft Entra para que OAuth funcione.",
  "settings.channels.email.outlookChecklistTitle": "Lista de comprobación de Outlook.com",
  "settings.channels.email.checklistCreateApp":
    "Crea un registro de aplicación de Microsoft Entra en Azure.",
  "settings.channels.email.checklistAccountTypes":
    "En Tipos de cuenta admitidos, permite las cuentas personales de Microsoft.",
  "settings.channels.email.checklistAuthPrefix": "En Autenticación, añade la plataforma",
  "settings.channels.email.checklistAuthPlatform": "Aplicaciones móviles y de escritorio",
  "settings.channels.email.checklistAuthSuffix": "con URI de redirección",
  "settings.channels.email.checklistPublicClientPrefix": "Si Azure muestra",
  "settings.channels.email.checklistPublicClient": "Permitir flujos de cliente público",
  "settings.channels.email.checklistPublicClientSuffix":
    ", actívalo para una aplicación PKCE de cliente nativo o público.",
  "settings.channels.email.checklistPasteId":
    "Pega aquí el ID de aplicación (cliente), mantén el tenant",
  "settings.channels.email.checklistKeepTenant": "para cuentas personales y, después, haz clic en",
  "settings.channels.email.connectMicrosoftAccount": "Conectar cuenta de Microsoft",
  "settings.channels.email.clientSecretOptionalHint":
    "El secreto de cliente es opcional. Déjalo vacío para una aplicación de escritorio pública o nativa que use PKCE.",
  "settings.channels.email.passwordRequired": "Contraseña *",
  "settings.channels.email.passwordPlaceholder": "Tu contraseña o contraseña de aplicación",
  "settings.channels.email.protonBridgeHint":
    "Requiere que Proton Mail Bridge esté instalado y en ejecución en local. Usa la contraseña del Bridge que se muestra en la aplicación Bridge.",
  "settings.channels.email.clientSecretLabel": "Secreto de cliente (opcional)",
  "settings.channels.email.clientSecretPlaceholder": "Secreto de cliente de Microsoft",
  "settings.channels.email.clientSecretHint":
    "Déjalo vacío si usas un registro de cliente público o nativo con PKCE.",
  "settings.channels.email.tenant": "Tenant",
  "settings.channels.email.tenantHintPrefix": "Usa",
  "settings.channels.email.tenantHintSuffix": "para cuentas de Outlook.com, Hotmail, Live y MSN.",
  "settings.channels.email.connecting": "Conectando...",
  "settings.channels.email.reconnectMicrosoftAccount": "Reconectar cuenta de Microsoft",
  "settings.channels.email.microsoftSignInHint":
    "CoWork abre el flujo de inicio de sesión de Microsoft en tu navegador y guarda el token de actualización para acceder al correo de Microsoft Graph.",
  "settings.channels.email.microsoftAuthorized": "Cuenta de Microsoft autorizada correctamente.",
  "settings.channels.email.oauthError": "Error de OAuth: {error}",
  "settings.channels.email.imapHostRequired": "Host IMAP *",
  "settings.channels.email.imapPort": "Puerto IMAP",
  "settings.channels.email.smtpHostRequired": "Host SMTP *",
  "settings.channels.email.smtpPort": "Puerto SMTP",
  "settings.channels.email.subjectFilterLabel": "Filtro de asunto (opcional)",
  "settings.channels.email.subjectFilterHint":
    "Procesa solo los correos que contengan este texto en el asunto",
  "settings.channels.email.loomBaseUrlRequired": "URL base de LOOM *",
  "settings.channels.email.loomAccessTokenRequired": "Token de acceso de LOOM *",
  "settings.channels.email.loomAccessTokenPlaceholder": "Token de acceso Bearer",
  "settings.channels.email.loomIdentityLabel": "Identidad de LOOM (opcional)",
  "settings.channels.email.mailboxFolder": "Carpeta de la bandeja de entrada",
  "settings.channels.email.pollInterval": "Intervalo de sondeo (ms)",
  "settings.channels.email.displayNameLabel": "Nombre para mostrar (opcional)",
  "settings.channels.email.displayNamePlaceholder": "Bot de CoWork",
  "settings.channels.email.displayNameHint": "Nombre que aparece en los mensajes salientes",
  "settings.channels.email.channelAdded": "Canal añadido correctamente",
  "settings.channels.email.cancel": "Cancelar",
  "settings.channels.email.adding": "Añadiendo...",
  "settings.channels.email.addEmail": "Añadir Email",
  "settings.channels.email.loomCredentialsRequired":
    "La URL base y el token de acceso de LOOM son obligatorios",
  "settings.channels.email.oauthCredentialsRequired":
    "El correo, el ID de cliente de OAuth y los tokens de OAuth son obligatorios",
  "settings.channels.email.passwordCredentialsRequired":
    "El correo, la contraseña, el host IMAP y el host SMTP son obligatorios",
  "settings.channels.email.clientIdRequired":
    "Se requiere el ID de cliente para iniciar OAuth de Microsoft.",
  "settings.channels.email.microsoftValidationFailed":
    "La validación de Microsoft Graph ha fallado",
  "settings.channels.email.microsoftReauthenticated": "Cuenta de Microsoft reautenticada",
  "settings.channels.email.microsoftReauthenticatedSession":
    "Cuenta de Microsoft reautenticada para esta sesión",
  "settings.channels.email.microsoftOauthFailed": "OAuth de Microsoft ha fallado",
  "settings.channels.feishu.loadingSettings": "Cargando ajustes de Feishu / Lark...",
  "settings.channels.feishu.connectHeading": "Conectar bot de Feishu / Lark",
  "settings.channels.feishu.description":
    "Usa una app personalizada con suscripciones a eventos activadas. CoWork alojará el webhook de callback en local y enviará las respuestas mediante la API de IM.",
  "settings.channels.feishu.appId": "ID de la app",
  "settings.channels.feishu.appSecret": "Secreto de la app",
  "settings.channels.feishu.verificationTokenLabel": "Token de verificación (Opcional)",
  "settings.channels.feishu.encryptKeyLabel": "Clave de cifrado (Opcional)",
  "settings.channels.feishu.encryptKeyHint":
    "Si se define, CoWork valida las firmas de Feishu y descifra el cuerpo de los callbacks.",
  "settings.channels.feishu.webhookPort": "Puerto del webhook",
  "settings.channels.feishu.webhookPath": "Ruta del webhook",
  "settings.channels.feishu.pairingCodeRequired": "Se requiere código de emparejamiento",
  "settings.channels.feishu.allowlistOnly": "Solo lista permitida",
  "settings.channels.feishu.openAccess": "Acceso abierto",
  "settings.channels.feishu.connecting": "Conectando...",
  "settings.channels.feishu.addChannel": "Añadir canal de Feishu / Lark",
  "settings.channels.feishu.connectedAs": "Conectado como {name}",
  "settings.channels.feishu.botFallback": "bot",
  "settings.channels.feishu.channelHeading": "Canal de Feishu / Lark",
  "settings.channels.feishu.testConnection": "Probar conexión",
  "settings.channels.feishu.disable": "Desactivar",
  "settings.channels.feishu.enable": "Activar",
  "settings.channels.feishu.remove": "Quitar",
  "settings.channels.feishu.accessControl": "Control de acceso",
  "settings.channels.feishu.generateDmPairingCode": "Generar código de emparejamiento de MD",
  "settings.channels.feishu.generating": "Generando...",
  "settings.channels.feishu.noPairedUsers": "Aún no hay usuarios emparejados.",
  "settings.channels.feishu.revokeAllAccess": "Revocar todo el acceso",
  "settings.channels.feishu.confirmRemove":
    "¿Seguro que quieres eliminar el canal de Feishu / Lark?",
  "settings.channels.googlechat.loadingSettings": "Cargando ajustes de Google Chat...",
  "settings.channels.googlechat.connectHeading": "Conectar el bot de Google Chat",
  "settings.channels.googlechat.connectDescription":
    "Crea un proyecto de Google Cloud con la API de Chat activada y una cuenta de servicio, y después configura el webhook.",
  "settings.channels.googlechat.botNamePlaceholder": "Mi bot de CoWork",
  "settings.channels.googlechat.serviceAccountKeyPath":
    "Ruta al archivo de clave de la cuenta de servicio",
  "settings.channels.googlechat.serviceAccountKeyPathHint":
    "Ruta completa al archivo de clave JSON descargado de Google Cloud Console",
  "settings.channels.googlechat.projectIdLabel": "ID del proyecto (opcional)",
  "settings.channels.googlechat.projectIdHint":
    "Déjalo vacío para usar el ID del proyecto de la clave de la cuenta de servicio",
  "settings.channels.googlechat.webhookPort": "Puerto del webhook",
  "settings.channels.googlechat.webhookPortHint":
    "Puerto local para recibir eventos de Google Chat (predeterminado: 3979)",
  "settings.channels.googlechat.webhookPath": "Ruta del webhook",
  "settings.channels.googlechat.webhookPathHint": "Ruta URL del endpoint del webhook",
  "settings.channels.googlechat.webhookSecret": "Secreto del webhook",
  "settings.channels.googlechat.webhookSecretPlaceholder": "Secreto compartido del webhook",
  "settings.channels.googlechat.webhookSecretHint":
    "Exige que las solicitudes entrantes del webhook de Google Chat incluyan este secreto compartido",
  "settings.channels.googlechat.securityPairingHint":
    "Los usuarios deben introducir un código generado en esta app para usar el bot",
  "settings.channels.googlechat.securityAllowlistHint":
    "Solo los ID de usuario de Google previamente aprobados pueden usar el bot",
  "settings.channels.googlechat.securityOpenHint":
    "Cualquiera que escriba al bot puede usarlo (no recomendado)",
  "settings.channels.googlechat.connectedAs": "✓ Conectado como {botUsername}",
  "settings.channels.googlechat.adding": "Añadiendo...",
  "settings.channels.googlechat.addChannel": "Añadir bot de Google Chat",
  "settings.channels.googlechat.goTo": "Ve a",
  "settings.channels.googlechat.enableChatApiAfter": "y activa la API de Google Chat",
  "settings.channels.googlechat.createServiceAccount": "Crea una cuenta de servicio:",
  "settings.channels.googlechat.createJsonKey": "Crea una clave JSON y descárgala",
  "settings.channels.googlechat.configureChatApp": "Configura la app de Chat:",
  "settings.channels.googlechat.setAppStatusBefore": "Establece",
  "settings.channels.googlechat.setAppStatusAfter": 'en "Live"',
  "settings.channels.googlechat.connectionSettingsBefore": "En",
  "settings.channels.googlechat.connectionSettingsAfter": ', selecciona "HTTP endpoint URL"',
  "settings.channels.googlechat.enterPublicWebhook":
    "Introduce la URL pública de tu webhook (usa ngrok para probar)",
  "settings.channels.googlechat.exposeWebhook":
    "Configura ngrok o un túnel para exponer tu webhook local:",
  "settings.channels.googlechat.useHttpsUrl": "Usa la URL HTTPS como endpoint del webhook",
  "settings.channels.googlechat.approveApp":
    "En Google Admin Console, aprueba la app para tu organización (si usas Workspace)",
  "settings.channels.googlechat.requiredApisHeading": "API y permisos necesarios",
  "settings.channels.googlechat.requiredApisDescription":
    "Activa estas API en Google Cloud Console:",
  "settings.channels.googlechat.coreMessaging": "Funcionalidad de mensajería básica",
  "settings.channels.googlechat.optionalPubSub": "Opcional, para el modo Pub/Sub",
  "settings.channels.googlechat.serviceAccountRoles": "La cuenta de servicio necesita estos roles:",
  "settings.channels.googlechat.readChatSpaces": "Leer espacios de chat",
  "settings.channels.googlechat.sendMessages": "Enviar mensajes",
  "settings.channels.googlechat.statusConnected": "● Conectado",
  "settings.channels.googlechat.statusConnecting": "○ Conectando...",
  "settings.channels.googlechat.statusDisconnected": "○ Desconectado",
  "settings.channels.googlechat.statusError": "● Error",
  "settings.channels.googlechat.enable": "Activar",
  "settings.channels.googlechat.disable": "Desactivar",
  "settings.channels.googlechat.test": "Probar",
  "settings.channels.googlechat.remove": "Eliminar",
  "settings.channels.googlechat.confirmRemove":
    "¿Seguro que quieres eliminar el canal de Google Chat?",
  "settings.channels.googlechat.generatePairingDescription":
    "Genera un código de un solo uso para que un usuario lo introduzca en Google Chat y obtenga acceso.",
  "settings.channels.googlechat.generating": "Generando...",
  "settings.channels.googlechat.generateDmCode": "Generar código de MD",
  "settings.channels.googlechat.contextPoliciesDescription":
    "Configura ajustes de seguridad distintos para mensajes directos y para espacios.",
  "settings.channels.googlechat.allowed": "✓ Permitido",
  "settings.channels.googlechat.pending": "○ Pendiente",
  "settings.channels.googlechat.revokeAllAccess": "Revocar todo el acceso",
  "settings.channels.googlechat.howToUse": "Cómo se usa",
  "settings.channels.googlechat.howToUseDescription":
    "Añade el bot a un espacio de Google Chat o envía un mensaje directo para iniciar una tarea.",
  "settings.channels.googlechat.commandStart": "Inicia el bot y obtén ayuda",
  "settings.channels.googlechat.commandHelp": "Muestra los comandos disponibles",
  "settings.channels.googlechat.commandWorkspaces": "Lista los espacios de trabajo disponibles",
  "settings.channels.googlechat.commandWorkspace":
    "Selecciona o muestra el espacio de trabajo actual",
  "settings.channels.googlechat.commandNewTask": "Inicia una tarea o conversación nueva",
  "settings.channels.googlechat.commandStatus": "Comprueba el estado del bot",
  "settings.channels.googlechat.commandCancel": "Cancela la tarea actual",
  "settings.channels.googlechat.commandPair": "Empareja con un código de emparejamiento",
  "settings.channels.imessage.connectHeading": "Conectar iMessage",
  "settings.channels.imessage.channelName": "Nombre del canal",
  "settings.channels.imessage.channelNamePlaceholder": "Mi iMessage",
  "settings.channels.imessage.cliPath": "Ruta del CLI (opcional)",
  "settings.channels.imessage.dbPath": "Ruta de la base de datos (opcional)",
  "settings.channels.imessage.securityMode": "Modo de seguridad",
  "settings.channels.imessage.dmPolicy": "Política de MD",
  "settings.channels.imessage.groupPolicy": "Política de grupos",
  "settings.channels.imessage.allowedContacts": "Contactos permitidos",
  "settings.channels.imessage.allowedContactsHint": "IDs de contacto o números separados por comas",
  "settings.channels.imessage.ambientMode": "Modo ambiente",
  "settings.channels.imessage.ambientModeHint":
    "Responder a todos los mensajes en chats permitidos",
  "settings.channels.imessage.silentUnauthorized": "Silencio para no autorizados",
  "settings.channels.imessage.silentUnauthorizedHint": "No responder a remitentes no autorizados",
  "settings.channels.imessage.captureSelfMessages": "Capturar mensajes propios",
  "settings.channels.imessage.captureSelfMessagesHint": "Incluir mensajes enviados desde este Mac",
  "settings.channels.imessage.macOSRequired": "iMessage requiere macOS",
  "settings.channels.imessage.imessageHeading": "iMessage",
  "settings.channels.imessage.imessageDescription":
    "Gestiona tu conexión de iMessage y ajustes de acceso.",
  "settings.channels.imessage.securitySettings": "Ajustes de seguridad",
  "settings.channels.imessage.messageSettings": "Ajustes de mensajes",
  "settings.channels.line.loadingSettings": "Cargando ajustes de LINE...",
  "settings.channels.line.connectHeading": "Conectar LINE",
  "settings.channels.line.description":
    "Conecta con la API de mensajería de LINE para recibir y enviar mensajes. Muy popular en Asia, con más de 200 millones de usuarios.",
  "settings.channels.line.channelNamePlaceholder": "Mi bot de LINE",
  "settings.channels.line.channelAccessToken": "Token de acceso del canal",
  "settings.channels.line.channelAccessTokenPlaceholder":
    "Tu token de acceso del canal de larga duración",
  "settings.channels.line.channelAccessTokenHint":
    "Se encuentra en la consola de desarrolladores de LINE, en los ajustes de la API de mensajería",
  "settings.channels.line.channelSecret": "Secreto del canal",
  "settings.channels.line.channelSecretPlaceholder": "Tu secreto del canal",
  "settings.channels.line.channelSecretHint": "Se usa para verificar las firmas de los webhooks",
  "settings.channels.line.webhookPort": "Puerto del webhook",
  "settings.channels.line.webhookPortHint":
    "Puerto del servidor de webhooks (predeterminado: 3100)",
  "settings.channels.line.credentialsRequired":
    "El token de acceso del canal y el secreto del canal son obligatorios",
  "settings.channels.line.securityPairingHint":
    "Los usuarios deben introducir un código generado en esta aplicación para usar el bot",
  "settings.channels.line.securityAllowlistHint":
    "Solo los IDs de usuario de LINE aprobados previamente pueden usar el bot",
  "settings.channels.line.securityOpenHint":
    "Cualquiera que escriba al bot puede usarlo (no recomendado)",
  "settings.channels.line.connectedAs": "Conectado como",
  "settings.channels.line.adding": "Añadiendo...",
  "settings.channels.line.addLine": "Añadir LINE",
  "settings.channels.line.goTo": "Ve a",
  "settings.channels.line.setupStep2": "Crea un canal de la API de mensajería",
  "settings.channels.line.setupStep3": "Copia el token de acceso del canal y el secreto del canal",
  "settings.channels.line.setupStep4": "Configura la URL de tu webhook en la consola",
  "settings.channels.line.setupStep5": "Usa ngrok para el desarrollo:",
  "settings.channels.line.featuresHeading": "Funciones de LINE",
  "settings.channels.line.featureRealtime": "Mensajería en tiempo real mediante webhooks",
  "settings.channels.line.featureMessages":
    "Compatibilidad con texto, stickers y mensajes enriquecidos",
  "settings.channels.line.featureReplyTokens":
    "Tokens de respuesta para respuestas rápidas y gratuitas",
  "settings.channels.line.featureGroups": "Compatibilidad con grupos y salas",
  "settings.channels.line.statusConnecting": "Conectando...",
  "settings.channels.line.statusError": "Error",
  "settings.channels.line.disable": "Desactivar",
  "settings.channels.line.enable": "Activar",
  "settings.channels.line.test": "Probar",
  "settings.channels.line.remove": "Quitar",
  "settings.channels.line.generatePairingDescription":
    "Genera un código de un solo uso para que un usuario lo introduzca en LINE y obtenga acceso.",
  "settings.channels.line.generating": "Generando...",
  "settings.channels.line.generateDmCode": "Generar código de MD",
  "settings.channels.line.contextPoliciesDescription":
    "Configura ajustes de seguridad distintos para los mensajes directos y los chats de grupo.",
  "settings.channels.line.userAllowed": "Permitido",
  "settings.channels.line.userPending": "Pendiente",
  "settings.channels.line.revokeAllAccess": "Revocar todo el acceso",
  "settings.channels.line.confirmRemove": "¿Seguro que quieres eliminar el canal de LINE?",
  "settings.channels.matrix.loadingSettings": "Cargando ajustes de Matrix...",
  "settings.channels.matrix.connectHeading": "Conectar Matrix",
  "settings.channels.matrix.connectDescription":
    "Conéctate a un homeserver de Matrix para recibir y enviar mensajes. Matrix es un protocolo de comunicación descentralizado y de código abierto.",
  "settings.channels.matrix.channelNamePlaceholder": "Mi Matrix",
  "settings.channels.matrix.homeserverUrl": "URL del homeserver",
  "settings.channels.matrix.homeserverHint": "La URL de tu homeserver de Matrix (incluye https://)",
  "settings.channels.matrix.userIdLabel": "ID de usuario",
  "settings.channels.matrix.userIdHint": "Tu ID de usuario de Matrix (ej., @user:matrix.org)",
  "settings.channels.matrix.accessTokenLabel": "Token de acceso",
  "settings.channels.matrix.accessTokenPlaceholder": "Introduce tu token de acceso",
  "settings.channels.matrix.accessTokenHint":
    "Se encuentra en Element: Settings > Help & About > Advanced",
  "settings.channels.matrix.deviceId": "ID de dispositivo (opcional)",
  "settings.channels.matrix.deviceIdPlaceholder": "Déjalo vacío para generarlo automáticamente",
  "settings.channels.matrix.roomIds": "ID de salas (opcional)",
  "settings.channels.matrix.roomIdsHint":
    "ID de salas separados por comas que escuchar (déjalo vacío para todas las salas unidas)",
  "settings.channels.matrix.securityPairingHint":
    "Los usuarios deben introducir un código generado en esta app para usar el bot",
  "settings.channels.matrix.securityAllowlistHint":
    "Solo los ID de usuario de Matrix previamente aprobados pueden usar el bot",
  "settings.channels.matrix.securityOpenHint":
    "Cualquiera que escriba al bot puede usarlo (no recomendado)",
  "settings.channels.matrix.requiredFields":
    "El homeserver, el ID de usuario y el token de acceso son obligatorios",
  "settings.channels.matrix.connectedAs": "✓ Conectado como {botUsername}",
  "settings.channels.matrix.adding": "Añadiendo...",
  "settings.channels.matrix.addChannel": "Añadir Matrix",
  "settings.channels.matrix.openClient": "Abre Element o tu cliente de Matrix",
  "settings.channels.matrix.goToAdvanced": "Ve a Settings > Help & About > Advanced",
  "settings.channels.matrix.copyAccessToken": "Copia tu token de acceso",
  "settings.channels.matrix.findUserId": "Encuentra tu ID de usuario en los ajustes de tu perfil",
  "settings.channels.matrix.enterCredentials":
    "Introduce arriba la URL del homeserver y las credenciales",
  "settings.channels.matrix.statusConnected": "● Conectado",
  "settings.channels.matrix.statusConnecting": "○ Conectando...",
  "settings.channels.matrix.statusDisconnected": "○ Desconectado",
  "settings.channels.matrix.statusError": "● Error",
  "settings.channels.matrix.enable": "Activar",
  "settings.channels.matrix.disable": "Desactivar",
  "settings.channels.matrix.test": "Probar",
  "settings.channels.matrix.remove": "Eliminar",
  "settings.channels.matrix.confirmRemove": "¿Seguro que quieres eliminar el canal de Matrix?",
  "settings.channels.matrix.generatePairingDescription":
    "Genera un código de un solo uso para que un usuario lo introduzca en Matrix y obtenga acceso.",
  "settings.channels.matrix.generating": "Generando...",
  "settings.channels.matrix.generateDmCode": "Generar código de MD",
  "settings.channels.matrix.contextPoliciesDescription":
    "Configura ajustes de seguridad distintos para mensajes directos y para chats de grupo.",
  "settings.channels.matrix.allowed": "✓ Permitido",
  "settings.channels.matrix.pending": "○ Pendiente",
  "settings.channels.matrix.revokeAllAccess": "Revocar todo el acceso",
  "settings.channels.mattermost.loadingSettings": "Cargando ajustes de Mattermost...",
  "settings.channels.mattermost.connectHeading": "Conectar Mattermost",
  "settings.channels.mattermost.description":
    "Conecta con tu servidor de Mattermost para recibir y enviar mensajes. Compatible con instancias autoalojadas y en la nube.",
  "settings.channels.mattermost.channelNamePlaceholder": "Mi Mattermost",
  "settings.channels.mattermost.serverUrl": "URL del servidor",
  "settings.channels.mattermost.serverUrlHint":
    "La URL de tu servidor de Mattermost (incluye https://)",
  "settings.channels.mattermost.personalAccessToken": "Token de acceso personal",
  "settings.channels.mattermost.tokenPlaceholder": "Introduce tu token de acceso",
  "settings.channels.mattermost.tokenHint":
    "Genera un token en Ajustes de la cuenta > Seguridad > Tokens de acceso personal",
  "settings.channels.mattermost.teamIdLabel": "ID del equipo (Opcional)",
  "settings.channels.mattermost.teamIdPlaceholder":
    "Déjalo vacío para usar el equipo predeterminado",
  "settings.channels.mattermost.teamIdHint": "Equipo específico en el que operar (opcional)",
  "settings.channels.mattermost.credentialsRequired":
    "La URL del servidor y el token de acceso son obligatorios",
  "settings.channels.mattermost.securityPairingHint":
    "Los usuarios deben introducir un código generado en esta aplicación para usar el bot",
  "settings.channels.mattermost.securityAllowlistHint":
    "Solo los IDs de usuario de Mattermost aprobados previamente pueden usar el bot",
  "settings.channels.mattermost.securityOpenHint":
    "Cualquiera que escriba al bot puede usarlo (no recomendado)",
  "settings.channels.mattermost.connectedAs": "Conectado como",
  "settings.channels.mattermost.adding": "Añadiendo...",
  "settings.channels.mattermost.addMattermost": "Añadir Mattermost",
  "settings.channels.mattermost.setupStep1": "Ve a tu servidor de Mattermost",
  "settings.channels.mattermost.setupStep2": "Haz clic en tu foto de perfil > Ajustes de la cuenta",
  "settings.channels.mattermost.setupStep3": "Ve a Seguridad > Tokens de acceso personal",
  "settings.channels.mattermost.setupStep4": "Haz clic en «Crear token» y copia el token",
  "settings.channels.mattermost.setupStep5": "Introduce la URL del servidor y el token arriba",
  "settings.channels.mattermost.statusConnecting": "Conectando...",
  "settings.channels.mattermost.statusError": "Error",
  "settings.channels.mattermost.disable": "Desactivar",
  "settings.channels.mattermost.enable": "Activar",
  "settings.channels.mattermost.test": "Probar",
  "settings.channels.mattermost.remove": "Quitar",
  "settings.channels.mattermost.generatePairingDescription":
    "Genera un código de un solo uso para que un usuario lo introduzca en Mattermost y obtenga acceso.",
  "settings.channels.mattermost.generating": "Generando...",
  "settings.channels.mattermost.generateDmCode": "Generar código de MD",
  "settings.channels.mattermost.contextPoliciesDescription":
    "Configura ajustes de seguridad distintos para los mensajes directos y los chats de grupo.",
  "settings.channels.mattermost.userAllowed": "Permitido",
  "settings.channels.mattermost.userPending": "Pendiente",
  "settings.channels.mattermost.revokeAllAccess": "Revocar todo el acceso",
  "settings.channels.mattermost.confirmRemove":
    "¿Seguro que quieres eliminar el canal de Mattermost?",
  "settings.channels.owner.heading": "Tu cuenta en este canal",
  "settings.channels.owner.description":
    "CoWork solo aprende de ti a partir de tus propios mensajes directos. Los mensajes de otras personas, y todos los mensajes de grupo, se guardan como información sobre ellas, no sobre ti. Indica aquí los ID de tus propias cuentas para que tus mensajes directos cuenten como tuyos.",
  "settings.channels.owner.accountIdsLabel": "Los ID de tu cuenta en este canal",
  "settings.channels.owner.oneIdPerLine": "Un ID por línea",
  "settings.channels.owner.saveAccountIds": "Guardar ID de cuenta",
  "settings.channels.owner.you": "Tú",
  "settings.channels.owner.notMe": "No soy yo",
  "settings.channels.owner.thisIsMe": "Este soy yo",
  "settings.channels.owner.saveFailed": "No se pudieron guardar los ID de cuenta.",
  "settings.channels.research.heading": "Canales de investigación",
  "settings.channels.research.descriptionBefore":
    "ID de chat cuyos mensajes se tratan como investigación de enlaces. Publica enlaces en estos chats y el agente generará un informe de hallazgos con clasificación. Usa",
  "settings.channels.research.descriptionAfter": "para descubrir los ID de chat.",
  "settings.channels.research.researchChatIds": "ID de chats de investigación",
  "settings.channels.research.hintBefore":
    "Un ID de chat por línea o separados por comas. Grupos de Telegram: números negativos (p. ej.",
  "settings.channels.research.hintMiddle": "). Grupos de WhatsApp: formato JID (p. ej.",
  "settings.channels.research.hintAfter": ").",
  "settings.channels.research.researchAgent": "Agente de investigación (opcional)",
  "settings.channels.research.defaultAgent": "Agente predeterminado",
  "settings.channels.research.agentHint":
    "Rol de agente para las tareas de investigación. Déjalo en predeterminado para usar el predeterminado del canal.",
  "settings.channels.research.saveResearchSettings": "Guardar ajustes de investigación",
  "settings.channels.signal.connectHeading": "Conectar Signal",
  "settings.channels.signal.setupInstructions": "Instrucciones de configuración:",
  "settings.channels.signal.installSignalCli": "Instalar signal-cli:",
  "settings.channels.signal.registerPhone": "Registrar tu número de teléfono:",
  "settings.channels.signal.orLinkDevice": "O vincular a un dispositivo existente:",
  "settings.channels.signal.scanQr": "Escanea el código QR con tu aplicación de Signal",
  "settings.channels.signal.channelName": "Nombre del canal",
  "settings.channels.signal.channelNamePlaceholder": "Mi Signal",
  "settings.channels.signal.phoneNumber": "Número de teléfono",
  "settings.channels.signal.securityMode": "Modo de seguridad",
  "settings.channels.signal.securityModeHint":
    "Controla quién puede interactuar con tu bot vía Signal",
  "settings.channels.signal.dmPolicy": "Política de MD",
  "settings.channels.signal.dmPolicyHint": "Cómo gestionar los mensajes directos",
  "settings.channels.signal.groupPolicy": "Política de grupos",
  "settings.channels.signal.groupPolicyHint": "Cómo gestionar los mensajes de grupo",
  "settings.channels.signal.allowedPhoneNumbers": "Números de teléfono permitidos",
  "settings.channels.signal.allowedNumbersHint":
    "Números separados por comas en formato E.164 (con prefijo +)",
  "settings.channels.signal.allowedNumbersPlaceholder": "+14155551234, +14155555678",
  "settings.channels.signal.trustMode": "Modo de confianza",
  "settings.channels.signal.trustModeHint":
    "Cómo gestionar las nuevas claves de identidad de contactos",
  "settings.channels.signal.trustTofu": "Confiar en el primer uso (predeterminado)",
  "settings.channels.signal.trustAlways": "Confiar siempre",
  "settings.channels.signal.trustManual": "Verificación manual",
  "settings.channels.signal.communicationMode": "Modo de comunicación",
  "settings.channels.signal.communicationModeHint": "Cómo comunicarse con signal-cli",
  "settings.channels.signal.modeNative": "Nativo (predeterminado)",
  "settings.channels.signal.modeDaemon": "Demonio (JSON-RPC)",
  "settings.channels.signal.sendReadReceipts": "Enviar confirmaciones de lectura",
  "settings.channels.signal.sendTypingIndicators": "Enviar indicadores de escritura",
  "settings.channels.signal.cliPath": "Ruta del CLI (opcional)",
  "settings.channels.signal.dataDirectory": "Directorio de datos (opcional)",
  "settings.channels.signal.signalHeading": "Signal",
  "settings.channels.signal.signalDescription":
    "Gestiona tu conexión de Signal y ajustes de acceso.",
  "settings.channels.signal.phone": "Teléfono:",
  "settings.channels.signal.securitySettings": "Ajustes de seguridad",
  "settings.channels.signal.messageSettings": "Ajustes de mensajes",
  "settings.channels.signal.pairingCode": "Código de emparejamiento",
  "settings.channels.signal.phoneRequired": "El número de teléfono es obligatorio",
  "settings.channels.slack.addWorkspace": "Añadir espacio de trabajo de Slack",
  "settings.channels.slack.workspaceLabel": "Etiqueta del espacio de trabajo",
  "settings.channels.slack.workspaceLabelPlaceholder": "Espacio de soporte",
  "settings.channels.slack.botToken": "Token del bot",
  "settings.channels.slack.appLevelToken": "Token de nivel de app",
  "settings.channels.slack.signingSecret": "Secreto de firma (Opcional)",
  "settings.channels.slack.securityMode": "Modo de seguridad",
  "settings.channels.slack.progressUpdates": "Actualizaciones de progreso",
  "settings.channels.slack.progressMinimal": "Mínimo",
  "settings.channels.slack.progressCurated": "Pasos intermedios seleccionados",
  "settings.channels.slack.connectedWorkspaces": "Espacios de trabajo conectados",
  "settings.channels.slack.generatePairingCode": "Generar código de emparejamiento de MD",
  "settings.channels.slack.authorizedUsers": "Usuarios autorizados",
  "settings.channels.slack.noUsersConnected":
    "Aún no hay usuarios conectados a este espacio de trabajo.",
  "settings.channels.slack.setupInstructions": "Instrucciones de configuración",
  "settings.channels.specialization.heading": "Especialización de canal",
  "settings.channels.specialization.description":
    "Dirige un canal, grupo o tema a un espacio de trabajo y rol de agente con orientación opcional.",
  "settings.channels.specialization.existingSpecialization": "Especialización existente",
  "settings.channels.specialization.chooseSpecialization": "Elige una especialización para editar",
  "settings.channels.specialization.channelDefault": "Predeterminado del canal",
  "settings.channels.specialization.disabledSuffix": " (desactivada)",
  "settings.channels.specialization.chatOrGroup": "Chat o grupo",
  "settings.channels.specialization.wholeChannelDefault": "Predeterminado de todo el canal",
  "settings.channels.specialization.pasteChatId": "O pega el ID de chat/grupo",
  "settings.channels.specialization.topicThreadId": "ID de tema/hilo",
  "settings.channels.specialization.optionalTopicThreadId": "ID de tema/hilo opcional",
  "settings.channels.specialization.displayName": "Nombre visible",
  "settings.channels.specialization.displayNamePlaceholder":
    "Grupo de soporte, tema de investigación, etc.",
  "settings.channels.specialization.workspace": "Espacio de trabajo",
  "settings.channels.specialization.agentRole": "Rol de agente",
  "settings.channels.specialization.guidance": "Orientación",
  "settings.channels.specialization.guidancePlaceholder":
    "Instrucciones añadidas a las nuevas tareas de este ámbito",
  "settings.channels.specialization.toolRestrictions": "Restricciones de herramientas",
  "settings.channels.specialization.allowSharedMemory":
    "Permitir contexto de memoria compartida para este grupo/tema",
  "settings.channels.specialization.enabled": "Activado",
  "settings.channels.specialization.duplicateScopeWarning":
    "Al guardar se sustituirá la especialización existente para este ámbito.",
  "settings.channels.specialization.updateSpecialization": "Actualizar especialización",
  "settings.channels.specialization.saveSpecialization": "Guardar especialización",
  "settings.channels.specialization.cancel": "Cancelar",
  "settings.channels.specialization.newSpecialization": "Nueva especialización",
  "settings.channels.specialization.loadFailed": "No se pudieron cargar las especializaciones",
  "settings.channels.specialization.saveFailed": "No se pudo guardar la especialización",
  "settings.channels.specialization.deleteFailed": "No se pudo eliminar la especialización",
  "settings.channels.teamsMeeting.loadingSettings": "Cargando los ajustes de reuniones de Teams...",
  "settings.channels.teamsMeeting.heading": "Transcripciones de reuniones de Teams",
  "settings.channels.teamsMeeting.descriptionIntro":
    "Guarda las transcripciones de las reuniones de Teams que organizas como notas Markdown locales que el agente puede leer. Las grabaciones se listan, pero solo se descargan cuando lo pides. Requiere un registro de aplicación de Azure con permisos delegados",
  "settings.channels.teamsMeeting.descriptionAnd": "y",
  "settings.channels.teamsMeeting.descriptionPermissions":
    "(consentimiento de administrador), un URI de redirección de",
  "settings.channels.teamsMeeting.descriptionSuffix":
    ", y el acceso a la API de transcripciones del inquilino habilitado.",
  "settings.channels.teamsMeeting.stateDisconnected": "Sin conectar",
  "settings.channels.teamsMeeting.stateSyncing": "Sincronizando",
  "settings.channels.teamsMeeting.stateError": "La última sincronización falló",
  "settings.channels.teamsMeeting.stateAuthExpired": "Sesión caducada",
  "settings.channels.teamsMeeting.stateBlocked": "Bloqueado por la política del inquilino",
  "settings.channels.teamsMeeting.never": "nunca",
  "settings.channels.teamsMeeting.applicationClientId": "ID de aplicación (cliente)",
  "settings.channels.teamsMeeting.tenant": "Inquilino (opcional)",
  "settings.channels.teamsMeeting.tenantPlaceholder": "organizations o el ID de tu inquilino",
  "settings.channels.teamsMeeting.connectSuccess":
    "Conectado. Se están buscando transcripciones en las reuniones recientes.",
  "settings.channels.teamsMeeting.waitingForSignIn":
    "Esperando el inicio de sesión de Microsoft...",
  "settings.channels.teamsMeeting.connectMicrosoftAccount": "Conectar cuenta de Microsoft",
  "settings.channels.teamsMeeting.lastSyncLine":
    "Última sincronización: {lastSync} · Próxima: {nextSync} · {saved} transcripción(es) guardada(s)",
  "settings.channels.teamsMeeting.pendingJobs": " · {waiting} en espera",
  "settings.channels.teamsMeeting.failedJobs.one": "No se pudo obtener {count} transcripción:",
  "settings.channels.teamsMeeting.failedJobs.many":
    "No se pudieron obtener {count} transcripciónes:",
  "settings.channels.teamsMeeting.syncingNow": "Sincronizando...",
  "settings.channels.teamsMeeting.syncNow": "Sincronizar ahora",
  "settings.channels.teamsMeeting.retryFailed": "Reintentar los fallidos",
  "settings.channels.teamsMeeting.confirmDisconnect":
    "¿Desconectar la captura de reuniones de Teams? Las transcripciones guardadas se conservan en el disco.",
  "settings.channels.teamsMeeting.syncOptionsHeading": "Opciones de sincronización",
  "settings.channels.teamsMeeting.pollIntervalLabel":
    "Buscar nuevas transcripciones cada (minutos)",
  "settings.channels.teamsMeeting.lookbackLabel": "Consultar hacia atrás (horas)",
  "settings.channels.teamsMeeting.notificationUrlLabel": "URL de notificación pública (opcional)",
  "settings.channels.teamsMeeting.notificationUrlHint":
    "Opcional. Si se define, CoWork se suscribe a las notificaciones de cambios de Graph en el puerto {port} para que las nuevas transcripciones lleguen antes. La suscripción se renueva automáticamente; la consulta periódica sigue funcionando en cualquier caso.",
  "settings.channels.teamsMeeting.subscriptionActive":
    "Suscripción activa hasta {expiresAt}; última notificación {lastNotification}.",
  "settings.channels.teamsMeeting.notificationPortLabel": "Puerto de notificaciones",
  "settings.channels.teamsMeeting.savedMessage": "Guardado.",
  "settings.channels.teamsMeeting.saveOptions": "Guardar opciones",
  "settings.channels.teamsMeeting.savedTranscriptsHeading": "Transcripciones guardadas",
  "settings.channels.teamsMeeting.artifactTurns.one": "{turns} intervención",
  "settings.channels.teamsMeeting.artifactTurns.many": "{turns} intervenciones",
  "settings.channels.teamsMeeting.showFile": "Mostrar archivo",
  "settings.channels.teamsMeeting.recordingDownloaded": "Grabación descargada.",
  "settings.channels.teamsMeeting.recordingSaved": "Grabación {index} guardada",
  "settings.channels.teamsMeeting.downloading": "Descargando...",
  "settings.channels.teamsMeeting.downloadRecording": "Descargar grabación {index}",
  "settings.channels.teams.loadingSettings": "Cargando ajustes de Microsoft Teams...",
  "settings.channels.teams.connectHeading": "Conectar el bot de Microsoft Teams",
  "settings.channels.teams.connectDescription":
    "Crea un recurso de Azure Bot y después introduce aquí las credenciales. Se requiere una URL pública de webhook.",
  "settings.channels.teams.botNamePlaceholder": "Mi bot de CoWork",
  "settings.channels.teams.appId": "ID de aplicación de Microsoft",
  "settings.channels.teams.appIdHint":
    "Se encuentra en Azure Portal > Bot Services > Configuration",
  "settings.channels.teams.appPassword": "Contraseña de aplicación de Microsoft",
  "settings.channels.teams.appPasswordHint":
    "Créala en Azure Portal > App Registrations > Certificates & secrets",
  "settings.channels.teams.tenantId": "ID de inquilino (opcional)",
  "settings.channels.teams.tenantIdPlaceholder": "Déjalo vacío para multiinquilino",
  "settings.channels.teams.tenantIdHint":
    "Solo es obligatorio para apps de un único inquilino. Déjalo vacío para multiinquilino.",
  "settings.channels.teams.webhookPort": "Puerto del webhook",
  "settings.channels.teams.webhookPortHint":
    "Puerto local para recibir mensajes de Teams (predeterminado: 3978)",
  "settings.channels.teams.securityPairingHint":
    "Los usuarios deben introducir un código generado en esta app para usar el bot",
  "settings.channels.teams.securityAllowlistHint":
    "Solo los ID de usuario de Teams previamente aprobados pueden usar el bot",
  "settings.channels.teams.securityOpenHint":
    "Cualquiera que escriba al bot puede usarlo (no recomendado)",
  "settings.channels.teams.connectedAs": "✓ Conectado como {botUsername}",
  "settings.channels.teams.adding": "Añadiendo...",
  "settings.channels.teams.addChannel": "Añadir bot de Teams",
  "settings.channels.teams.goTo": "Ve a",
  "settings.channels.teams.createBotResource":
    "Crea un nuevo recurso de Azure Bot con tipo Multi-tenant o Single-tenant",
  "settings.channels.teams.configurationBefore": "En el recurso de bot, ve a",
  "settings.channels.teams.configurationAfter": "para encontrar el ID de aplicación de Microsoft",
  "settings.channels.teams.managePassword":
    'Haz clic en "Manage Password" para ir a App Registration y crea un nuevo secreto de cliente',
  "settings.channels.teams.channelsBefore": "En",
  "settings.channels.teams.channelsAfter": ", añade Microsoft Teams como canal",
  "settings.channels.teams.exposeWebhook":
    "Configura ngrok o un túnel para exponer tu webhook local:",
  "settings.channels.teams.setMessagingEndpoint": "Establece el endpoint de mensajería en:",
  "settings.channels.teams.messagingEndpointBefore":
    "En Azure Bot > Configuration, establece el endpoint de mensajería en tu URL pública +",
  "settings.channels.teams.requiredPermissions": "Permisos necesarios",
  "settings.channels.teams.requiredPermissionsDescription":
    "Asegúrate de que tu Azure Bot tenga estos permisos de Microsoft Graph:",
  "settings.channels.teams.readUserProfile": "Leer el perfil del usuario",
  "settings.channels.teams.sendMessagesInChannels": "Enviar mensajes en canales",
  "settings.channels.teams.readWriteChats": "Leer y escribir chats",
  "settings.channels.teams.statusConnected": "● Conectado",
  "settings.channels.teams.statusConnecting": "○ Conectando...",
  "settings.channels.teams.statusDisconnected": "○ Desconectado",
  "settings.channels.teams.statusError": "● Error",
  "settings.channels.teams.enable": "Activar",
  "settings.channels.teams.disable": "Desactivar",
  "settings.channels.teams.test": "Probar",
  "settings.channels.teams.remove": "Eliminar",
  "settings.channels.teams.confirmRemove":
    "¿Seguro que quieres eliminar el canal de Microsoft Teams?",
  "settings.channels.teams.generatePairingDescription":
    "Genera un código de un solo uso para que un usuario lo introduzca en Teams y obtenga acceso.",
  "settings.channels.teams.generating": "Generando...",
  "settings.channels.teams.generateDmCode": "Generar código de MD",
  "settings.channels.teams.contextPoliciesDescription":
    "Configura ajustes de seguridad distintos para mensajes directos y para chats de grupo.",
  "settings.channels.teams.allowed": "✓ Permitido",
  "settings.channels.teams.pending": "○ Pendiente",
  "settings.channels.teams.revokeAllAccess": "Revocar todo el acceso",
  "settings.channels.teams.howToUse": "Cómo se usa",
  "settings.channels.teams.howToUseDescription":
    "Envía un mensaje directo al bot o menciónalo (@BotName) en un canal de Teams para iniciar una tarea.",
  "settings.channels.teams.commandStart": "Inicia el bot y obtén ayuda",
  "settings.channels.teams.commandHelp": "Muestra los comandos disponibles",
  "settings.channels.teams.commandWorkspaces": "Lista los espacios de trabajo disponibles",
  "settings.channels.teams.commandWorkspace": "Selecciona o muestra el espacio de trabajo actual",
  "settings.channels.teams.commandNewTask": "Inicia una tarea o conversación nueva",
  "settings.channels.teams.commandStatus": "Comprueba el estado del bot",
  "settings.channels.teams.commandCancel": "Cancela la tarea actual",
  "settings.channels.teams.commandPair": "Empareja con un código de emparejamiento",
  "settings.channels.telegram.connectHeading": "Conectar bot de Telegram",
  "settings.channels.telegram.botName": "Nombre del bot",
  "settings.channels.telegram.botNamePlaceholder": "Mi bot de CoWork",
  "settings.channels.telegram.botToken": "Token del bot",
  "settings.channels.telegram.botTokenHint": "Obtién esto de @BotFather después de crear tu bot",
  "settings.channels.telegram.securityMode": "Modo de seguridad",
  "settings.channels.telegram.groupRouting": "Enrutamiento de grupos",
  "settings.channels.telegram.groupRoutingHint":
    "Usa enrutamiento más estricto en grupos de Telegram concurridos.",
  "settings.channels.telegram.routingRule": "Regla de enrutamiento",
  "settings.channels.telegram.mentionsOrCommands": "Menciones o comandos de barra",
  "settings.channels.telegram.mentionsOnly": "Solo menciones o respuestas",
  "settings.channels.telegram.commandsOnly": "Solo comandos de barra",
  "settings.channels.telegram.allMessages": "Todos los mensajes de grupo",
  "settings.channels.telegram.allowedGroupIds": "IDs de chats de grupo permitidos (Opcional)",
  "settings.channels.telegram.allowedGroupIdsLabel": "IDs de chats de grupo permitidos",
  "settings.channels.telegram.generatePairingCode": "Generar código de emparejamiento de MD",
  "settings.channels.telegram.pairingDescription":
    "Genera un código de un solo uso para que un usuario lo introduzca en Telegram y obtenga acceso.",
  "settings.channels.telegram.generating": "Generando...",
  "settings.channels.telegram.generateDmCode": "Generar código de MD",
  "settings.channels.telegram.contextPolicies": "Políticas de contexto",
  "settings.channels.telegram.authorizedUsers": "Usuarios autorizados",
  "settings.channels.telegram.noUsersConnected": "Aún no hay usuarios conectados.",
  "settings.channels.telegram.securityModeHeading": "Modo de seguridad",
  "settings.channels.telegram.groupRoutingHeading": "Enrutamiento de grupos",
  "settings.channels.twilioSms.title": "Twilio SMS",
  "settings.channels.twilioSms.description":
    "Envía y recibe SMS/MMS a través de Twilio. Los mensajes entrantes y los acuses de entrega llegan como webhooks firmados, así que el puerto de abajo debe ser accesible en la URL base HTTPS pública. Los contactos que responden STOP quedan registrados, pero nunca reciben respuesta.",
  "settings.channels.twilioSms.accountSid": "SID de cuenta",
  "settings.channels.twilioSms.authToken": "Token de autenticación",
  "settings.channels.twilioSms.authTokenHint":
    "También se usa para verificar la cabecera X-Twilio-Signature en cada webhook.",
  "settings.channels.twilioSms.sendingNumber": "Número de envío",
  "settings.channels.twilioSms.sendingNumberHint":
    "Formato E.164. Déjalo vacío si usas un servicio de mensajería.",
  "settings.channels.twilioSms.messagingServiceSid": "SID del servicio de mensajería",
  "settings.channels.twilioSms.publicHttpsBaseUrl": "URL base HTTPS pública",
  "settings.channels.twilioSms.publicHttpsBaseUrlHint":
    "La dirección pública que redirige a esta máquina. Twilio firma exactamente esta URL, así que debe coincidir con la que configures en la consola de Twilio. Si la URL de tu túnel cambia, actualízala aquí.",
  "settings.channels.twilioSms.webhookPort": "Puerto del webhook",
  "settings.channels.twilioSms.inboundPath": "Ruta de entrada",
  "settings.channels.twilioSms.statusCallbackPath": "Ruta de callback de estado",
  "settings.channels.twilioSms.provideSendingNumber":
    "Indica un número de envío o un SID de servicio de mensajería.",
  "settings.channels.twilioSms.sendingNumberE164":
    "El número de envío debe estar en formato E.164, p. ej. +15551234567.",
  "settings.channels.twilioSms.publicUrlHttps": "La URL base pública debe empezar por https://.",
  "settings.channels.twilioSms.consoleHint":
    'En la consola de Twilio, configura "A message comes in" como {inboundUrl} (HTTP POST). Los acuses de entrega se solicitan automáticamente en {statusUrl}.',
  "settings.channels.webhook.loadingSettings": "Cargando los ajustes de {title}...",
  "settings.channels.webhook.channelHeading": "Canal {title}",
  "settings.channels.webhook.addChannel": "Añadir canal {title}",
  "settings.channels.webhook.connectedAs": "Conectado como {username}",
  "settings.channels.webhook.botFallback": "bot",
  "settings.channels.webhook.connecting": "Conectando...",
  "settings.channels.webhook.testing": "Probando...",
  "settings.channels.webhook.testConnection": "Probar conexión",
  "settings.channels.webhook.updateSettings": "Actualizar ajustes",
  "settings.channels.webhook.disable": "Desactivar",
  "settings.channels.webhook.enable": "Activar",
  "settings.channels.webhook.remove": "Eliminar",
  "settings.channels.webhook.cancel": "Cancelar",
  "settings.channels.webhook.unchanged": "Sin cambios",
  "settings.channels.webhook.saveAndTest": "Guardar y probar",
  "settings.channels.webhook.securityPairingRequired": "Se requiere código de emparejamiento",
  "settings.channels.webhook.securityAllowlistOnly": "Solo lista permitida",
  "settings.channels.webhook.securityOpenAccess": "Acceso abierto",
  "settings.channels.webhook.securityHint":
    "Los remitentes desconocidos no reciben respuesta. Para emparejar, genera un código aquí y pide a la persona que lo envíe como mensaje.",
  "settings.channels.webhook.updateSettingsDescription":
    "Deja un campo vacío para conservar su valor actual. Los secretos nunca se muestran.",
  "settings.channels.webhook.confirmRemove":
    "¿Eliminar el canal {title}? Se borrarán las credenciales guardadas.",
  "settings.channels.webhook.webhookHealth": "Estado del webhook",
  "settings.channels.webhook.lastInboundMessage": "Último mensaje entrante:",
  "settings.channels.webhook.rejectedWebhooks.one":
    "{count} webhook rechazado, el más reciente {time}: {reason}",
  "settings.channels.webhook.rejectedWebhooks.many":
    "{count} webhooks rechazados, el más reciente {time}: {reason}",
  "settings.channels.webhook.pendingInbound.one":
    "{count} mensaje entrante en espera de procesarse",
  "settings.channels.webhook.pendingInbound.many":
    "{count} mensajes entrantes en espera de procesarse",
  "settings.channels.webhook.retrying": " ({count} reintentando; último error: {error})",
  "settings.channels.webhook.unknown": "desconocido",
  "settings.channels.webhook.repliesHeld":
    "Respuestas retenidas hasta que el contacto vuelva a escribir:",
  "settings.channels.webhook.deliveriesLast24h": "Entregas en las últimas 24 horas:",
  "settings.channels.webhook.noneReported": "ninguna registrada",
  "settings.channels.webhook.deliveryStateTo": "{state} a {chatId}",
  "settings.channels.webhook.errorDetail": " · error {code}",
  "settings.channels.webhook.accessControl": "Control de acceso",
  "settings.channels.webhook.generating": "Generando...",
  "settings.channels.webhook.generatePairingCode": "Generar código de emparejamiento de MD",
  "settings.channels.webhook.noPairedUsers": "Aún no hay usuarios emparejados.",
  "settings.channels.webhook.revokeAllAccess": "Revocar todo el acceso",
  "settings.channels.webhook.never": "nunca",
  "settings.channels.wecom.loadingSettings": "Cargando ajustes de WeCom...",
  "settings.channels.wecom.connectHeading": "Conectar bot de WeCom",
  "settings.channels.wecom.description":
    "Configura una aplicación empresarial y apunta su URL de callback a CoWork. Las respuestas se envían mediante la API de mensajería de la aplicación de WeCom.",
  "settings.channels.wecom.corpId": "ID de empresa",
  "settings.channels.wecom.agentId": "ID del agente",
  "settings.channels.wecom.secret": "Secreto",
  "settings.channels.wecom.token": "Token",
  "settings.channels.wecom.encodingAesKeyLabel": "Clave AES de cifrado (Opcional)",
  "settings.channels.wecom.encodingAesKeyHint":
    "Usa la clave de callback de 43 caracteres si los callbacks cifrados están activados.",
  "settings.channels.wecom.webhookPort": "Puerto del webhook",
  "settings.channels.wecom.webhookPath": "Ruta del webhook",
  "settings.channels.wecom.pairingCodeRequired": "Se requiere código de emparejamiento",
  "settings.channels.wecom.allowlistOnly": "Solo lista permitida",
  "settings.channels.wecom.openAccess": "Acceso abierto",
  "settings.channels.wecom.connecting": "Conectando...",
  "settings.channels.wecom.addChannel": "Añadir canal de WeCom",
  "settings.channels.wecom.connectedAs": "Conectado como {name}",
  "settings.channels.wecom.botFallback": "bot",
  "settings.channels.wecom.channelHeading": "Canal de WeCom",
  "settings.channels.wecom.testConnection": "Probar conexión",
  "settings.channels.wecom.disable": "Desactivar",
  "settings.channels.wecom.enable": "Activar",
  "settings.channels.wecom.remove": "Quitar",
  "settings.channels.wecom.accessControl": "Control de acceso",
  "settings.channels.wecom.generateDmPairingCode": "Generar código de emparejamiento de MD",
  "settings.channels.wecom.generating": "Generando...",
  "settings.channels.wecom.noPairedUsers": "Aún no hay usuarios emparejados.",
  "settings.channels.wecom.revokeAllAccess": "Revocar todo el acceso",
  "settings.channels.wecom.confirmRemove": "¿Seguro que quieres eliminar el canal de WeCom?",
  "settings.channels.whatsappCloud.title": "WhatsApp Business",
  "settings.channels.whatsappCloud.description":
    "Conecta un número de WhatsApp Business a través de la Cloud API de Meta. Es independiente del canal personal de WhatsApp. Meta debe alcanzar el webhook por HTTPS público, así que expón el puerto de abajo con un túnel o un proxy inverso y, después, suscribe la aplicación al campo de webhook {field}.",
  "settings.channels.whatsappCloud.phoneNumberId": "ID del número de teléfono",
  "settings.channels.whatsappCloud.phoneNumberIdHint":
    "WhatsApp Manager > API Setup. Este es el ID numérico, no el número de teléfono.",
  "settings.channels.whatsappCloud.accessToken": "Token de acceso",
  "settings.channels.whatsappCloud.accessTokenHint":
    "Usa un token de usuario del sistema; los tokens temporales de API Setup caducan a las 24 horas.",
  "settings.channels.whatsappCloud.appSecret": "Secreto de la aplicación",
  "settings.channels.whatsappCloud.appSecretHint":
    "Aplicación de Meta > Settings > Basic. Se usa para verificar cada firma de webhook.",
  "settings.channels.whatsappCloud.verifyToken": "Token de verificación del webhook",
  "settings.channels.whatsappCloud.verifyTokenHint":
    "Cualquier cadena aleatoria de 8+ caracteres; introduce el mismo valor en la configuración del webhook de Meta.",
  "settings.channels.whatsappCloud.fallbackTemplateName": "Nombre de la plantilla alternativa",
  "settings.channels.whatsappCloud.fallbackTemplateNameHint":
    "Plantilla aprobada que se envía (como máximo una vez al día por contacto) cuando un contacto no ha escrito en las últimas 24 horas. La respuesta en sí se retiene y se entrega en cuanto vuelve a escribir. Sin plantilla, esas respuestas fallan con una explicación.",
  "settings.channels.whatsappCloud.fallbackTemplateLanguage": "Idioma de la plantilla alternativa",
  "settings.channels.whatsappCloud.webhookPort": "Puerto del webhook",
  "settings.channels.whatsappCloud.webhookPath": "Ruta del webhook",
  "settings.channels.whatsappCloud.endpointHint":
    "Webhook local: puerto {port}, ruta {path}. Configura la URL de callback de Meta con tu dirección HTTPS pública más esta ruta.",
  "settings.channels.whatsapp.connectHeading": "Conectar WhatsApp",
  "settings.channels.whatsapp.channelName": "Nombre del canal",
  "settings.channels.whatsapp.channelNamePlaceholder": "Mi WhatsApp",
  "settings.channels.whatsapp.securityMode": "Modo de seguridad",
  "settings.channels.whatsapp.securityModeHint":
    "Controla quién puede interactuar con tu bot vía WhatsApp",
  "settings.channels.whatsapp.allowedPhoneNumbers": "Números de teléfono permitidos",
  "settings.channels.whatsapp.selfChatMode": "Modo de auto-chat",
  "settings.channels.whatsapp.selfChatModeEnabled": "Modo de auto-chat activado",
  "settings.channels.whatsapp.responsePrefix": "Prefijo de respuesta",
  "settings.channels.whatsapp.responsePrefixHint":
    'Prefijo añadido a los mensajes del bot (ej., "🤖" o "[CoWork]")',
  "settings.channels.whatsapp.ingestOtherChats": "Ingerir otros chats (solo registro)",
  "settings.channels.whatsapp.howItWorks": "Cómo funciona",
  "settings.channels.whatsapp.scanQrCode": "Escanear código QR",
  "settings.channels.whatsapp.generatingQr": "Generando código QR...",
  "settings.channels.whatsapp.waitingForQr": "Esperando código QR...",
  "settings.channels.whatsapp.authorizedUsers": "Usuarios autorizados",
  "settings.channels.whatsapp.noUsersConnected": "Aún no hay usuarios conectados.",
  "settings.channels.whatsapp.generatePairingCode": "Generar código de emparejamiento de MD",
  "settings.channels.common.connectHeading": "Conectar {channel}",
  "settings.channels.common.channelName": "Nombre del canal",
  "settings.channels.common.botName": "Nombre del bot",
  "settings.channels.common.status": "Estado:",
  "settings.channels.common.connected": "Conectado",
  "settings.channels.common.disconnected": "Desconectado",
  "settings.channels.common.connectionSuccessful": "Conexión correcta",
  "settings.channels.common.connectionFailed": "Error de conexión",
  "settings.channels.common.testing": "Probando...",
  "settings.channels.common.testConnection": "Probar conexión",
  "settings.channels.common.saving": "Guardando...",
  "settings.channels.common.saveSettings": "Guardar ajustes",
  "settings.channels.common.loading": "Cargando...",
  "settings.channels.common.securityMode": "Modo de seguridad",
  "settings.channels.common.securityModeHint": "Controla quién puede interactuar con tu bot",
  "settings.channels.common.securityOpen": "Abierto (cualquiera puede escribir)",
  "settings.channels.common.securityAllowlist": "Lista permitida (solo usuarios específicos)",
  "settings.channels.common.securityPairing": "Emparejamiento (requiere código para conectar)",
  "settings.channels.common.securityPairingRecommended": "Código de emparejamiento (Recomendado)",
  "settings.channels.common.securityAllowlistOnly": "Solo lista permitida",
  "settings.channels.common.securityOpenAnyone": "Abierto (Cualquiera puede usar)",
  "settings.channels.common.dmPolicy": "Política de MD",
  "settings.channels.common.dmPolicyHint": "Cómo gestionar los mensajes directos",
  "settings.channels.common.dmOpen": "Abierto",
  "settings.channels.common.dmAllowlist": "Lista permitida",
  "settings.channels.common.dmPairing": "Emparejamiento (predeterminado)",
  "settings.channels.common.dmPairingDefault": "Código de emparejamiento",
  "settings.channels.common.dmDisabled": "Desactivado",
  "settings.channels.common.groupPolicy": "Política de grupos",
  "settings.channels.common.groupPolicyHint": "Cómo gestionar los mensajes de grupo",
  "settings.channels.common.groupOpen": "Abierto",
  "settings.channels.common.groupAllowlist": "Lista permitida (predeterminado)",
  "settings.channels.common.groupAllowlistOnly": "Solo lista permitida",
  "settings.channels.common.groupDisabled": "Desactivado",
  "settings.channels.common.pairingCode": "Código de emparejamiento",
  "settings.channels.common.generatePairingCode": "Generar código de emparejamiento de MD",
  "settings.channels.common.pairingCodeGenerated": "Código de emparejamiento generado",
  "settings.channels.common.authorizedUsers": "Usuarios autorizados",
  "settings.channels.common.noUsersConnected": "Aún no hay usuarios conectados.",
  "settings.channels.common.setupInstructions": "Instrucciones de configuración",
  "settings.channels.common.addChannel": "Añadir canal",
  "settings.channels.common.removeChannel": "Eliminar canal",
  "settings.channels.common.disconnect": "Desconectar",
  "settings.channels.common.reconnect": "Reconectar",
  "settings.channels.common.save": "Guardar",
  "settings.channels.common.delete": "Eliminar",
  "settings.channels.common.baseUrl": "URL base",
  "settings.channels.common.optional": "(Opcional)",
  "settings.channels.common.required": "*",
  "settings.channels.common.contextPolicies": "Políticas de contexto",
  "settings.channels.common.availableCommands": "Comandos disponibles",
  "settings.channels.panel.customSkills": "Skills personalizadas",
  "settings.channels.panel.skillStore": "Skill Store",
  "settings.channels.panel.git": "Git",
  "settings.channels.panel.connectors": "Conectores",
  "settings.channels.panel.identity": "Identidad",
  "settings.channels.panel.gitConnectorsIdentity": "Git, conectores e identidad",
  "settings.channels.panel.accessDescription": "Acceso remoto y acceso web",
  "settings.channels.panel.remoteAccess": "Acceso remoto",
  "settings.channels.panel.webAccess": "Acceso web",
  "settings.channels.common.connecting": "Conectando...",
  "settings.channels.common.adding": "Añadiendo...",
  "settings.channels.common.disable": "Desactivar",
  "settings.channels.common.enable": "Activar",
  "settings.channels.common.error": "Error",
  "settings.channels.common.test": "Probar",
  "settings.channels.common.remove": "Eliminar",
  "settings.channels.common.updating": "Actualizando...",
  "settings.channels.common.allowed": "Permitido",
  "settings.channels.common.pending": "Pendiente",
  "settings.channels.common.revokeAllAccess": "Revocar todo el acceso",
  "settings.channels.common.cancel": "Cancelar",
  "settings.channels.common.generateDmCode": "Generar código de MD",
  "settings.channels.common.pairingExpiry":
    "Comparte este código con los usuarios que quieran conectarse. Caduca en 5 minutos.",
  "settings.channels.common.restrictedSecurity":
    "Configura opciones de seguridad distintas para mensajes directos y chats de grupo.",
  "settings.channels.common.pairingModeHint":
    "Los usuarios deben introducir un código generado en esta aplicación para usar el bot",
  "settings.channels.common.openModeHint":
    "Cualquiera que escriba al bot puede usarlo (no recomendado)",
  "settings.channels.common.connectionSuccessfulExclamation": "¡Conexión correcta!",
  "settings.channels.common.connectionTestSuccessful": "¡Prueba de conexión correcta!",
  "settings.channels.common.connectionSuccessfulChecked": "✓ Conexión correcta",
  "settings.channels.common.ambientSilentHint":
    "No envía respuestas de «emparejamiento requerido» o «sin autorización» (útil para la ingesta pasiva).",
  "settings.channels.common.commandStart": "- Iniciar el bot y obtener ayuda",
  "settings.channels.common.commandHelp": "- Mostrar los comandos disponibles",
  "settings.channels.common.commandWorkspaces": "- Mostrar los espacios de trabajo disponibles",
  "settings.channels.common.commandWorkspace":
    "- Seleccionar o mostrar el espacio de trabajo actual",
  "settings.channels.common.commandAddWorkspace": "- Añadir un espacio de trabajo mediante su ruta",
  "settings.channels.common.commandNewTask": "- Iniciar una tarea o conversación nueva",
  "settings.channels.common.commandProvider": "- Cambiar o mostrar el proveedor de LLM actual",
  "settings.channels.common.commandModels": "- Mostrar los modelos de IA disponibles",
  "settings.channels.common.commandModel": "- Cambiar o mostrar el modelo actual",
  "settings.channels.common.commandStatus": "- Comprobar el estado del bot",
  "settings.channels.common.commandCancel": "- Cancelar la tarea actual",
  "settings.channels.common.commandTask": "- Ejecutar una tarea directamente",
  "settings.channels.common.commandPair": "- Vincular mediante un código de emparejamiento",
  "settings.channels.discord.loadingSettings": "Cargando ajustes de Discord...",
  "settings.channels.discord.confirmRemove": "¿Seguro que quieres eliminar el canal de Discord?",
  "settings.channels.discord.description":
    "Crea un bot en Discord Developer Portal e introduce aquí las credenciales.",
  "settings.channels.discord.applicationIdHint":
    "En Discord Developer Portal, en General Information de tu aplicación",
  "settings.channels.discord.tokenHint":
    "En Discord Developer Portal, en la sección Bot de tu aplicación",
  "settings.channels.discord.guildIdsHint":
    "IDs de servidores separados por comas para registrar al instante los comandos de barra. Déjalo en blanco para usar comandos globales (pueden tardar hasta una hora en propagarse).",
  "settings.channels.discord.allowlistHint":
    "Solo pueden usar el bot los usuarios de Discord con un ID previamente autorizado",
  "settings.channels.discord.addBot": "Añadir bot de Discord",
  "settings.channels.discord.stepNewApp": "Pulsa «New Application» y ponle un nombre",
  "settings.channels.discord.stepAppId": "Copia el Application ID de General Information",
  "settings.channels.discord.stepAddBot": "Abre la sección Bot y pulsa «Add Bot»",
  "settings.channels.discord.stepResetToken": "Pulsa «Reset Token» y copia el token del bot",
  "settings.channels.discord.stepEnableIntent":
    "En Privileged Gateway Intents, activa «Message Content Intent»",
  "settings.channels.discord.stepOAuth":
    "Abre OAuth2 > URL Generator y selecciona «bot» y «applications.commands»",
  "settings.channels.discord.stepPermissions":
    "Selecciona los permisos Send Messages, Read Message History y Use Slash Commands",
  "settings.channels.discord.stepOpenUrl":
    "Copia y abre la URL generada para añadir el bot a tu servidor",
  "settings.channels.discord.pairingDescription":
    "Genera un código de un solo uso para que un usuario lo introduzca en Discord y obtenga acceso.",
  "settings.channels.discord.pairingHint":
    "El usuario debe usar el comando /pair con este código en un plazo de 5 minutos",
  "settings.channels.telegram.loadingSettings": "Cargando ajustes de Telegram...",
  "settings.channels.telegram.confirmRemove": "¿Seguro que quieres eliminar el canal de Telegram?",
  "settings.channels.telegram.description":
    "Crea un bot con @BotFather en Telegram e introduce aquí el token del bot.",
  "settings.channels.telegram.allowlistHint":
    "Solo pueden usar el bot los usuarios de Telegram con un ID previamente autorizado",
  "settings.channels.telegram.allowedGroupIdsHint":
    "IDs separados por comas de los grupos que pueden activar el bot. Déjalo en blanco para permitir todos los grupos.",
  "settings.channels.telegram.addBot": "Añadir bot de Telegram",
  "settings.channels.telegram.restrictRouting":
    "Limita el enrutamiento a grupos concretos si necesitas más control.",
  "settings.channels.telegram.saveRouting": "Guardar ajustes de enrutamiento",
  "settings.channels.telegram.userAllowed": "✓ Permitido",
  "settings.channels.telegram.userPending": "○ Pendiente",
  "settings.channels.owner.hint.telegram":
    "Tu ID numérico de usuario de Telegram (por ejemplo, 123456789). Aparece en Usuarios autorizados una vez que escribes al bot.",
  "settings.channels.owner.hint.slack":
    "Tu ID de miembro de Slack (empieza por U o W). En Slack, abre tu perfil, elige Más y luego Copiar ID de miembro.",
  "settings.channels.owner.hint.discord":
    "Tu ID de usuario de Discord (un número largo). Activa el modo de desarrollador en Discord, haz clic derecho en tu nombre y elige Copiar ID de usuario.",
  "settings.channels.owner.hint.whatsapp":
    "Tu número de teléfono en formato internacional (por ejemplo, +15551234567). El modo de chat contigo mismo ya cuenta como tú.",
  "settings.channels.owner.hint.phone":
    "Tu número de teléfono en formato internacional o el correo de tu ID de Apple, tal como aparece en Usuarios autorizados.",
  "settings.channels.owner.hint.matrix": "Tu ID de usuario de Matrix, por ejemplo @you:matrix.org.",
  "settings.channels.owner.hint.googlechat":
    "El nombre de recurso de usuario de Google Chat, por ejemplo users/123456789.",
  "settings.channels.owner.hint.default":
    "Tu ID de usuario en este canal, tal como aparece en Usuarios autorizados después de escribir a CoWork.",
  "settings.channels.slack.loadingSettings": "Cargando ajustes de Slack...",
  "settings.channels.slack.description":
    "Conecta uno o varios espacios de trabajo de Slack con tokens distintos de bot y aplicación.",
  "settings.channels.slack.curatedHint":
    "El modo detallado envía a Slack avisos breves sobre la planificación y los pasos mientras se ejecuta la tarea.",
  "settings.channels.slack.pairingHint": "Pide al usuario que envíe `/pair <code>` en Slack.",
  "settings.channels.slack.stepNewApp":
    "Crea una aplicación por cada espacio de trabajo al que quieras añadir CoWork.",
  "settings.channels.slack.stepSocketMode":
    "Activa Socket Mode y crea un token de aplicación con `connections:write`.",
  "settings.channels.slack.stepBotScopes":
    "Añade los permisos de bot `app_mentions:read`, `chat:write`, `im:history`, `im:read`, `im:write`, `users:read` y `files:write`.",
  "settings.channels.slack.stepSubscribe":
    "Suscríbete a `app_mention` y `message.im` e instala la aplicación en el espacio de trabajo.",
  "settings.channels.whatsapp.loadingSettings": "Cargando ajustes de WhatsApp...",
  "settings.channels.whatsapp.description":
    "Conecta tu cuenta de WhatsApp para recibir y enviar mensajes. Tendrás que escanear un código QR con la aplicación de WhatsApp de tu teléfono.",
  "settings.channels.whatsapp.phoneNumbersHint":
    "Números de teléfono separados por comas en formato E.164 (sin +)",
  "settings.channels.whatsapp.selfChatSetupHint":
    "Activa esta opción si usas tu propio número de WhatsApp para enviarte mensajes. Las respuestas del bot llevarán un prefijo para distinguirlas de tus mensajes.",
  "settings.channels.whatsapp.ingestSetupHint":
    "Al activarlo, CoWork OS incorpora los mensajes del resto de tus chats de WhatsApp al registro local (para resúmenes programados o seguimientos) sin responder fuera del chat contigo mismo.",
  "settings.channels.whatsapp.tipLabel": "Consejo:",
  "settings.channels.whatsapp.setupTip":
    "Para obtener el mejor resultado, usa otro número de WhatsApp para el bot. Así aparecerá como un contacto independiente en lugar de enviarte mensajes a ti mismo.",
  "settings.channels.whatsapp.noteLabel": "Nota:",
  "settings.channels.whatsapp.sessionNote":
    "La sesión de WhatsApp Web puede cerrarse si usas la misma cuenta en otra instancia de WhatsApp Web.",
  "settings.channels.whatsapp.stepConnect": "Pulsa «Conectar WhatsApp» arriba",
  "settings.channels.whatsapp.stepQr": "Aparecerá un código QR",
  "settings.channels.whatsapp.stepOpen": "Abre WhatsApp en tu teléfono",
  "settings.channels.whatsapp.stepSettings": "Ve a Ajustes > Dispositivos vinculados",
  "settings.channels.whatsapp.stepScan": "Pulsa «Vincular un dispositivo» y escanea el código QR",
  "settings.channels.whatsapp.scanInstructions":
    "Abre WhatsApp en tu teléfono, ve a Ajustes > Dispositivos vinculados y escanea este código QR.",
  "settings.channels.whatsapp.qrAlt": "Código QR de WhatsApp",
  "settings.channels.whatsapp.qrRefresh":
    "El código QR se actualiza automáticamente. Si no funciona, prueba a eliminar el canal y volver a añadirlo.",
  "settings.channels.whatsapp.selfChatDescription":
    "Configura cómo identifica el bot sus mensajes cuando te escribes a ti mismo",
  "settings.channels.whatsapp.selfChatHint":
    "Activa esta opción si usas tu propio número de WhatsApp. Las respuestas del bot llevarán un prefijo para distinguirlas de tus mensajes.",
  "settings.channels.whatsapp.ingestHint":
    "En el modo de chat contigo mismo, incorpora tus otros chats de WhatsApp al registro local sin responder.",
  "settings.channels.whatsapp.connectedTip":
    "Para obtener el mejor resultado, usa otro número de WhatsApp para el bot. Después, desactiva el modo de chat contigo mismo: el bot aparecerá como un contacto independiente.",
  "settings.channels.whatsapp.logout": "Cerrar sesión",
  "settings.channels.whatsapp.confirmRemove":
    "¿Seguro que quieres eliminar el canal de WhatsApp? Se cerrará tu sesión de WhatsApp.",
  "settings.channels.whatsapp.confirmLogout":
    "¿Seguro que quieres cerrar sesión en WhatsApp? Tendrás que volver a escanear el código QR.",
  "settings.channels.whatsapp.pairingDescription":
    "Genera un código de un solo uso para que un usuario lo introduzca en WhatsApp y obtenga acceso.",
  "settings.channels.whatsapp.pairingHint":
    "El usuario debe enviar este código al bot en un plazo de 5 minutos",
  "settings.channels.whatsapp.ambientHint":
    "En el modo de chat contigo mismo, incorpora los mensajes de otros chats de WhatsApp al registro local sin responder.",
  "settings.channels.signal.loadingSettings": "Cargando ajustes de Signal...",
  "settings.channels.signal.confirmRemove": "¿Seguro que quieres eliminar el canal de Signal?",
  "settings.channels.signal.description":
    "Conecta Signal para recibir y enviar mensajes con cifrado de extremo a extremo. Debes instalar signal-cli y registrarlo con tu número de teléfono.",
  "settings.channels.signal.downloadFrom": "O descárgalo desde",
  "settings.channels.signal.phoneHint":
    "Tu número de teléfono registrado en Signal en formato E.164 (con prefijo +)",
  "settings.channels.signal.cliPathHint":
    "Ruta al ejecutable signal-cli. Déjala en blanco para usar la predeterminada.",
  "settings.channels.signal.dataDirectoryHint":
    "Directorio de datos de signal-cli. Déjalo en blanco para usar la ubicación predeterminada.",
  "settings.channels.bluebubbles.contactsHint":
    "Números de teléfono o correos separados por comas (déjalo en blanco para permitirlos todos)",
  "settings.channels.bluebubbles.ambientHint":
    "Al activarlo, los mensajes se guardan en el registro local y solo se procesan los comandos (mensajes que empiezan por «/»).",
  "settings.channels.bluebubbles.outgoingHint":
    "Incorpora al registro los mensajes enviados desde tu cuenta de iMessage (como outgoing_user) para detectar mejor los seguimientos.",
  "settings.channels.bluebubbles.allowlistHint":
    "Solo pueden usar el bot los contactos previamente autorizados",
  "settings.channels.bluebubbles.serverFallback": "Servidor BlueBubbles",
  "settings.channels.imessage.confirmRemove": "¿Seguro que quieres eliminar el canal de iMessage?",
  "settings.channels.imessage.macOnly":
    "La integración con iMessage solo está disponible en macOS.",
  "settings.channels.imessage.loadingSettings": "Cargando ajustes de iMessage...",
  "settings.channels.imessage.description":
    "Conecta iMessage para recibir y enviar mensajes. Necesitas la herramienta de línea de comandos imsg y permisos de macOS.",
  "settings.channels.imessage.setupHeading": "Instrucciones de configuración:",
  "settings.channels.imessage.installCli": "Instala la herramienta imsg:",
  "settings.channels.imessage.grantDiskAccess": "Concede acceso total al disco:",
  "settings.channels.imessage.diskAccessHint":
    "imsg necesita acceso total al disco para leer la base de datos de Mensajes.",
  "settings.channels.imessage.signInHeading": "Inicia sesión en Mensajes:",
  "settings.channels.imessage.signInHint":
    "Abre la aplicación Mensajes e inicia sesión con tu ID de Apple",
  "settings.channels.imessage.allowlist": "Lista permitida (solo contactos específicos)",
  "settings.channels.imessage.securityHint":
    "Controla quién puede interactuar con el bot a través de iMessage",
  "settings.channels.imessage.contactsHint":
    "Números de teléfono (E.164) o direcciones de correo separados por comas",
  "settings.channels.imessage.cliPathHint":
    "Ruta a imsg. Déjala en blanco para usar la predeterminada.",
  "settings.channels.imessage.databasePathHint":
    "Ruta a la base de datos de Mensajes. Déjala en blanco para usar la ubicación predeterminada.",
  "settings.channels.imessage.ambientHint":
    "Al activarlo, los mensajes de iMessage se incorporan al registro local y solo se procesan los comandos (mensajes que empiezan por «/»).",
  "settings.channels.imessage.outgoingSetupHint":
    "Incorpora al registro los mensajes enviados desde la cuenta local de Mensajes (como outgoing_user) para detectar mejor los seguimientos.",
  "settings.channels.imessage.accountLabel": "Cuenta:",
  "settings.channels.imessage.ambientInbox": "Bandeja de entrada pasiva",
  "settings.channels.imessage.ambientInboxHint":
    "Incorpora mensajes al registro local y procesa solo los comandos explícitos (mensajes que empiezan por «/»).",
  "settings.channels.imessage.outgoingHint":
    "Incorpora los mensajes enviados desde la cuenta local de Mensajes (direction=outgoing_user). Solo se registran para evitar bucles.",
  "settings.channels.imessage.silentHint":
    "No envía respuestas de «emparejamiento requerido» o «sin autorización».",
  "settings.channels.specialization.chooseToEdit": "Elige una especialización para editarla",
  "settings.channels.specialization.topicId": "ID del tema o hilo",
  "settings.channels.specialization.optionalTopicId": "ID del tema o hilo (opcional)",
  "settings.channels.specialization.sharedMemory":
    "Permitir el contexto de memoria compartida para este grupo o tema",
  "settings.channels.specialization.replaceHint":
    "Al guardar, se sustituirá la especialización existente de este ámbito.",
  "settings.channels.specialization.update": "Actualizar especialización",
  "settings.channels.specialization.save": "Guardar especialización",
  "settings.channels.specialization.create": "Nueva especialización",
  "settings.connectors.loading": "Cargando ajustes de conectores...",
  "settings.connectors.heading": "Conectores",
  "settings.connectors.filterAll": "Todos",
  "settings.connectors.filterConnected": "Conectados",
  "settings.connectors.filterAvailable": "Disponibles",
  "settings.connectors.searchConnectors": "Buscar conectores",
  "settings.connectors.clearSearch": "Borrar la búsqueda de conectores",
  "settings.connectors.allCategories": "Todas las categorías",
  "settings.connectors.categoryProductivity": "Productividad",
  "settings.connectors.categoryCommunication": "Comunicación",
  "settings.connectors.categoryFinance": "Finanzas",
  "settings.connectors.categoryLegal": "Legal",
  "settings.connectors.categoryDevTools": "Herramientas de desarrollo",
  "settings.connectors.customConnector": "+ Conector personalizado",
  "settings.connectors.storageProductivitySection": "Almacenamiento y productividad",
  "settings.connectors.mcpConnectorsSection": "Conectores MCP",
  "settings.connectors.blockedByAdministrator": "Bloqueado por el administrador",
  "settings.connectors.noMatchSearch": "Ningún conector coincide con esta búsqueda.",
  "settings.connectors.noMatchFilter": "Ningún conector coincide con este filtro.",
  "settings.connectors.connectorDetails": "Detalles del conector",
  "settings.connectors.customConnectorHeading": "Conector personalizado",
  "settings.connectors.nameLabel": "Nombre",
  "settings.connectors.commandLabel": "Comando",
  "settings.connectors.argumentsLabel": "Argumentos (separados por espacios)",
  "settings.connectors.namePlaceholder": "Mi conector",
  "settings.connectors.cancel": "Cancelar",
  "settings.connectors.adding": "Añadiendo...",
  "settings.connectors.addConnector": "Añadir conector",
  "settings.connectors.statusConnecting": "Conectando",
  "settings.connectors.statusReconnecting": "Reconectando",
  "settings.connectors.statusError": "Error",
  "settings.connectors.installFailed": "No se pudo instalar {name}: {message}",
  "settings.connectors.installConnectorFailed": "No se pudo instalar el conector: {message}",
  "settings.connectors.addConnectorFailed": "No se pudo añadir el conector: {message}",
  "settings.connectors.disconnectFailed": "No se pudo desconectar",
  "settings.connectors.connected": "Conectado",
  "settings.connectors.disconnected": "Desconectado",
  "settings.connectors.components.filterAll": "Todos",
  "settings.connectors.components.filterConnected": "Conectados",
  "settings.connectors.components.filterAvailable": "Disponibles",
  "settings.connectors.components.searchConnectors": "Buscar conectores",
  "settings.connectors.components.clearSearch": "Borrar la búsqueda de conectores",
  "settings.connectors.components.allCategories": "Todas las categorías",
  "settings.connectors.components.categoryProductivity": "Productividad",
  "settings.connectors.components.categoryCommunication": "Comunicación",
  "settings.connectors.components.categoryFinance": "Finanzas",
  "settings.connectors.components.categoryLegal": "Legal",
  "settings.connectors.components.categoryDevTools": "Herramientas de desarrollo",
  "settings.connectors.components.customConnector": "+ Conector personalizado",
  "settings.connectors.components.storageProductivitySection": "Almacenamiento y productividad",
  "settings.connectors.components.mcpConnectorsSection": "Conectores MCP",
  "settings.connectors.components.blockedByAdministrator": "Bloqueado por el administrador",
  "settings.connectors.components.noMatchSearch": "Ningún conector coincide con esta búsqueda.",
  "settings.connectors.components.noMatchFilter": "Ningún conector coincide con este filtro.",
  "settings.connectors.components.connectorDetails": "Detalles del conector",
  "settings.connectors.components.customConnectorHeading": "Conector personalizado",
  "settings.connectors.components.nameLabel": "Nombre",
  "settings.connectors.components.commandLabel": "Comando",
  "settings.connectors.components.argumentsLabel": "Argumentos (separados por espacios)",
  "settings.connectors.components.namePlaceholder": "Mi conector",
  "settings.connectors.components.cancel": "Cancelar",
  "settings.connectors.components.adding": "Añadiendo...",
  "settings.connectors.components.addConnector": "Añadir conector",
  "settings.connectors.components.statusConnecting": "Conectando",
  "settings.connectors.components.statusReconnecting": "Reconectando",
  "settings.connectors.components.statusError": "Error",
  "settings.connectors.components.loading": "Cargando ajustes de conectores...",
  "settings.connectors.components.heading": "Conectores",
  "settings.connectors.components.connected": "Conectado",
  "settings.connectors.components.disconnected": "Desconectado",
  "settings.connectors.components.installFailed": "No se pudo instalar {name}: {message}",
  "settings.connectors.components.installConnectorFailed":
    "No se pudo instalar el conector: {message}",
  "settings.connectors.components.addConnectorFailed": "No se pudo añadir el conector: {message}",
  "settings.connectors.components.disconnectFailed": "No se pudo desconectar",
  "settings.connectors.components.desc.salesforce": "CRM (cuentas, casos, oportunidades).",
  "settings.connectors.components.desc.jira": "Seguimiento de incidencias para equipos.",
  "settings.connectors.components.desc.hubspot":
    "Objetos de CRM para contactos, empresas y acuerdos.",
  "settings.connectors.components.desc.zendesk": "Tickets de soporte y operaciones con clientes.",
  "settings.connectors.components.desc.servicenow": "Registros ITSM y API de tablas.",
  "settings.connectors.components.desc.linear": "Seguimiento de proyectos e incidencias (GraphQL).",
  "settings.connectors.components.desc.asana": "Tareas y proyectos de gestión del trabajo.",
  "settings.connectors.components.desc.okta": "Gestión de usuarios y directorios.",
  "settings.connectors.components.desc.resend":
    "Envío de correo transaccional y gestión de webhooks entrantes.",
  "settings.connectors.components.desc.google-workspace":
    "Un único conector MCP de Google para Gmail, Calendar, Drive, Docs, Sheets, Slides, Tasks, Chat y Contactos opcionales de solo lectura.",
  "settings.connectors.components.desc.discord":
    "Gestión de gremios, canales, roles, mensajes y webhooks.",
  "settings.connectors.components.desc.figma":
    "Genera diagramas y mejor código a partir del contexto de Figma.",
  "settings.connectors.components.desc.vercel":
    "Analiza, depura y gestiona proyectos y despliegues.",
  "settings.connectors.components.desc.monday":
    "Gestiona proyectos, tableros y flujos de trabajo en monday.com.",
  "settings.connectors.components.desc.maps":
    "Búsqueda de lugares cercanos, rutas a pie y consulta de zona horaria con OSM por defecto y Google Maps opcional.",
  "settings.connectors.components.desc.home-assistant":
    "Lee estados de dispositivos y controla entidades incluidas en la lista blanca de tu instancia de Home Assistant.",
  "settings.connectors.components.desc.miro":
    "Accede a tableros de Miro y crea contenido nuevo en ellos.",
  "settings.connectors.components.desc.meshy":
    "Crea modelos 3D, personajes con esqueleto y piezas imprimibles con Meshy AI.",
  "settings.connectors.components.desc.supabase":
    "Gestiona bases de datos, autenticación y almacenamiento.",
  "settings.connectors.components.desc.excalidraw":
    "MCP para crear diagramas interactivos dibujados a mano en Excalidraw.",
  "settings.connectors.components.desc.stripe":
    "Herramientas de procesamiento de pagos e infraestructura financiera.",
  "settings.connectors.components.desc.huggingface":
    "Accede a Hugging Face Hub y a miles de aplicaciones de Gradio.",
  "settings.connectors.components.desc.ahrefs": "Analítica de SEO y búsqueda con IA.",
  "settings.connectors.components.desc.mermaid-chart":
    "Valida la sintaxis de Mermaid y renderiza diagramas como SVG de alta calidad.",
  "settings.connectors.components.desc.cloudflare":
    "Crea aplicaciones con cómputo, almacenamiento e IA.",
  "settings.connectors.components.desc.make":
    "Ejecuta escenarios de Make y gestiona tu cuenta de Make.",
  "settings.connectors.components.desc.clinical-trials": "Accede a datos de ClinicalTrials.gov.",
  "settings.connectors.components.desc.smartsheet": "Analiza y gestiona datos de Smartsheet.",
  "settings.connectors.components.desc.netlify":
    "Crea, despliega, gestiona y protege sitios web en Netlify.",
  "settings.connectors.components.desc.airtable": "Lleva tus bases de Airtable a tus sesiones.",
  "settings.connectors.components.desc.paypal": "Accede a la plataforma de pagos de PayPal.",
  "settings.connectors.components.desc.square":
    "Busca y gestiona datos de transacciones, comercios y pagos.",
  "settings.connectors.components.desc.attio": "Busca, gestiona y actualiza tu CRM de Attio.",
  "settings.connectors.components.desc.honeycomb":
    "Consulta y explora datos de observabilidad y SLO.",
  "settings.connectors.components.desc.calcom":
    "Gestiona tipos de evento, disponibilidad y reservas.",
  "settings.connectors.components.desc.cloudinary":
    "Gestiona, transforma y entrega tus imágenes y vídeos.",
  "settings.connectors.components.desc.tavily":
    "Conecta tus agentes de IA a la web. Búsqueda en tiempo real, extracción, mapeo y rastreo.",
  "settings.connectors.components.desc.tldraw":
    "Boceta, dibuja y crea diagramas. Gestiona archivos de lienzo locales .tldr.",
  "settings.connectors.components.desc.amplitude":
    "Busca, accede y obtén información de tus datos analíticos de Amplitude.",
  "settings.connectors.components.desc.clerk":
    "Añade autenticación, organizaciones y facturación. Gestiona usuarios y sesiones.",
  "settings.connectors.components.desc.mem":
    "El cuaderno de IA para todo lo que tienes en mente. Notas, colecciones y búsqueda.",
  "settings.connectors.components.desc.grafana":
    "Accede a paneles, fuentes de datos, alertas y más de Grafana.",
  "settings.connectors.components.desc.mailtrap":
    "Envía correos y gestiona plantillas con Mailtrap.",
  "settings.connectors.components.desc.socket":
    "Servidor MCP para analizar dependencias. Consulta puntuaciones de seguridad para npm, PyPI y más.",
  "settings.connectors.components.desc.metabase":
    "Servidor MCP de alto rendimiento para acceder a los datos analíticos de Metabase.",
  "settings.connectors.components.desc.shadcn-ui":
    "Servidor MCP para componentes de shadcn/ui. Explora, busca e instala componentes.",
  "settings.connectors.components.desc.growthbook":
    "Indicadores de función y pruebas A/B. Crea experimentos y gestiona conexiones de SDK.",
  "settings.connectors.components.desc.drafts":
    "Servidor MCP para la app Drafts en macOS. Crea, busca y gestiona borradores.",
  "settings.connectors.components.desc.fantastical":
    "Lee eventos y tareas y crea elementos nuevos desde el calendario Fantastical (macOS).",
  "settings.connectors.components.desc.tomba":
    "Servidor MCP para la API de búsqueda y verificación de correos de Tomba.",
  "settings.connectors.components.desc.daloopa":
    "Datos financieros normalizados y presentaciones, de solo lectura.",
  "settings.connectors.components.desc.morningstar":
    "Datos de empresas, fondos y mercados, de solo lectura.",
  "settings.connectors.components.desc.spglobal":
    "Inteligencia financiera, calificaciones y datos de mercado, de solo lectura.",
  "settings.connectors.components.desc.factset":
    "Datos financieros, de mercado y contexto de investigación, de solo lectura.",
  "settings.connectors.components.desc.moodys":
    "Calificaciones, entidades y documentos de riesgo, de solo lectura.",
  "settings.connectors.components.desc.mtnewswires": "Noticias de mercado, de solo lectura.",
  "settings.connectors.components.desc.aiera":
    "Eventos, transcripciones y presentaciones, de solo lectura.",
  "settings.connectors.components.desc.lseg":
    "Datos de mercado, noticias y analítica financiera, de solo lectura.",
  "settings.connectors.components.desc.pitchbook":
    "Datos de empresas y operaciones de mercados privados, de solo lectura.",
  "settings.connectors.components.desc.chronograph":
    "Seguimiento de carteras y datos de fondos, de solo lectura.",
  "settings.connectors.components.desc.egnyte":
    "Búsqueda y recuperación de documentos financieros, de solo lectura.",
  "settings.connectors.components.field.instanceUrl": "URL de la instancia",
  "settings.connectors.components.field.instanceSubdomain": "Subdominio de la instancia",
  "settings.connectors.components.field.username": "Nombre de usuario",
  "settings.connectors.components.field.password": "Contraseña",
  "settings.connectors.components.field.accessToken": "Token de acceso",
  "settings.connectors.components.field.apiKey": "Clave de API",
  "settings.connectors.components.field.apiToken": "Token de API",
  "settings.connectors.components.field.baseUrl": "URL base",
  "settings.connectors.components.field.longLivedAccessToken": "Token de acceso de larga duración",
  "settings.connectors.components.field.botToken": "Token del bot",
  "settings.connectors.components.field.applicationId": "ID de la aplicación",
  "settings.connectors.components.field.defaultGuildIdOptional":
    "ID de gremio predeterminado (opcional)",
  "settings.connectors.components.field.token": "Token",
  "settings.connectors.components.field.provider": "Proveedor",
  "settings.connectors.components.field.googleMapsApiKeyOptional":
    "Clave de API de Google Maps (opcional)",
  "settings.connectors.components.field.nominatimBaseUrlOptional":
    "URL base de Nominatim (opcional)",
  "settings.connectors.components.field.osrmBaseUrlOptional": "URL base de OSRM (opcional)",
  "settings.connectors.components.field.timezoneLookup":
    "Consulta de zona horaria (auto, google, open-meteo, off)",
  "settings.connectors.components.field.controllableDomains":
    "Dominios controlables (vacío desactiva las llamadas a servicios)",
  "settings.connectors.components.field.controllableEntities":
    "Entidades controlables (opcional, se permite *)",
  "settings.connectors.components.field.oauthToken": "Token de OAuth",
  "settings.connectors.components.field.meshyApiKey":
    "Clave de API de Meshy (meshy.ai → Settings → API)",
  "settings.connectors.components.field.projectUrl": "URL del proyecto",
  "settings.connectors.components.field.serviceRoleKey": "Clave de rol de servicio",
  "settings.connectors.components.field.secretKey": "Clave secreta",
  "settings.connectors.components.field.teamIdOptional": "ID del equipo (opcional)",
  "settings.connectors.components.field.personalAccessTokenOptional":
    "Token de acceso personal (opcional)",
  "settings.connectors.components.field.personalAccessToken": "Token de acceso personal",
  "settings.connectors.components.field.environment": "Entorno",
  "settings.connectors.components.field.squareAccessToken": "Token de acceso de Square",
  "settings.connectors.components.field.sandboxMode": "Modo sandbox",
  "settings.connectors.components.field.cloudName": "Nombre de la nube",
  "settings.connectors.components.field.apiSecret": "Secreto de API",
  "settings.connectors.components.field.tldrawDirectory": "Directorio de tldraw",
  "settings.connectors.components.field.serviceAccountToken": "Token de cuenta de servicio",
  "settings.connectors.components.field.defaultFromEmail": "Correo remitente predeterminado",
  "settings.connectors.components.field.accountId": "ID de la cuenta",
  "settings.connectors.components.field.apiKeyOptionalForPublic":
    "Clave de API (opcional para contenido público)",
  "settings.connectors.components.field.email": "Correo electrónico",
  "settings.connectors.components.field.oktaBaseUrl": "URL base de Okta",
  "settings.connectors.components.placeholder.instanceSubdomain": "dev12345",
  "settings.connectors.components.placeholder.defaultGuildIdUnused":
    "https://instance.service-now.com",
  "settings.connectors.components.placeholder.auto": "auto",
  "settings.connectors.components.placeholder.teamIdOptional": "Para el despliegue",
  "settings.connectors.components.placeholder.meshyKey": "msy_...",
  "settings.connectors.components.placeholder.tldrawDirectory": "~/.tldraw (predeterminado)",
  "settings.connectors.components.placeholder.paypalEnvironment": "SANDBOX o PRODUCTION",
  "settings.connectors.components.placeholder.squareSandbox": "true para probar",
  "settings.connectors.components.placeholder.customCommand": "npx",
  "settings.connectors.components.placeholder.customArgs": "-y @my-org/my-mcp-server",
  "settings.connectors.components.profile.back": "Atrás",
  "settings.connectors.components.profile.close": "Cerrar",
  "settings.connectors.components.profile.installing": "Instalando...",
  "settings.connectors.components.profile.installAndConnect": "Instalar y conectar",
  "settings.connectors.components.profile.disconnecting": "Desconectando...",
  "settings.connectors.components.profile.disconnect": "Desconectar",
  "settings.connectors.components.profile.connecting": "Conectando...",
  "settings.connectors.components.profile.connect": "Conectar",
  "settings.connectors.components.profile.updating": "Actualizando...",
  "settings.connectors.components.profile.update": "Actualizar",
  "settings.connectors.components.profile.oauthSetup": "Configuración de OAuth",
  "settings.connectors.components.profile.configure": "Configurar",
  "settings.connectors.components.profile.examples": "Ejemplos",
  "settings.connectors.components.profile.exampleOutput": "Resultado de ejemplo",
  "settings.connectors.components.profile.keyFeatures": "Funciones clave",
  "settings.connectors.components.profile.developedBy": "Desarrollado por",
  "settings.connectors.components.profile.trustWarning":
    "Usa solo conectores de desarrolladores en los que confíes.",
  "settings.connectors.components.profile.tools": "Herramientas",
  "settings.connectors.components.profile.details": "Detalles",
  "settings.connectors.components.profile.version": "Versión",
  "settings.connectors.components.profile.updateAvailable": "Actualización disponible",
  "settings.connectors.components.profile.capabilities": "Capacidades",
  "settings.connectors.components.profile.capabilityInteractive": "Interactivo",
  "settings.connectors.components.profile.moreInfo": "Más información",
  "settings.connectors.components.profile.documentation": "Documentación",
  "settings.connectors.components.profile.support": "Soporte",
  "settings.connectors.components.profile.author": "Autor",
  "settings.connectors.components.profile.connectorUrl": "URL del conector",
  "settings.connectors.components.profile.copyUrl": "Copiar URL",
  "settings.connectors.components.profile.toolsAvailableOne": "{count} herramienta disponible",
  "settings.connectors.components.profile.toolsAvailableMany": "{count} herramientas disponibles",
  "settings.connectors.components.profile.updateFailed":
    "Error en la actualización del servidor MCP.",
  "settings.connectors.components.profile.connectionFailed": "Error al conectar",
  "settings.connectors.components.modal.configurationAria": "Configuración de {serverName}",
  "settings.connectors.components.modal.configurationHeading": "Configuración de {serverName}",
  "settings.connectors.components.modal.setupAria": "Configuración de {serverName}",
  "settings.connectors.components.modal.setupHeading": "Configuración de {serverName}",
  "settings.connectors.components.modal.setupMethod": "Método de configuración",
  "settings.connectors.components.modal.manualToken": "Token manual",
  "settings.connectors.components.modal.clientId": "ID de cliente",
  "settings.connectors.components.modal.clientSecret": "Secreto de cliente",
  "settings.connectors.components.modal.loginUrl": "URL de inicio de sesión",
  "settings.connectors.components.modal.loginUrlHint":
    "Usa https://test.salesforce.com para organizaciones sandbox.",
  "settings.connectors.components.modal.scopes": "Ámbitos",
  "settings.connectors.components.modal.redirectUri":
    "URI de redirección: http://127.0.0.1:18765/oauth/callback",
  "settings.connectors.components.modal.authorizing": "Autorizando...",
  "settings.connectors.components.modal.authorizeNamed": "Autorizar {name}",
  "settings.connectors.components.modal.selectJiraSite": "Seleccionar sitio de Jira",
  "settings.connectors.components.modal.chooseSite": "Elige un sitio",
  "settings.connectors.components.modal.saving": "Guardando...",
  "settings.connectors.components.modal.saveJiraConnection": "Guardar conexión de Jira",
  "settings.connectors.components.modal.subdomain": "Subdominio",
  "settings.connectors.components.modal.subdomainPlaceholder": "tu-empresa",
  "settings.connectors.components.modal.googleConsoleHint":
    "Crea credenciales en console.cloud.google.com. URI de redirección: http://127.0.0.1:18765/oauth/callback",
  "settings.connectors.components.modal.googleContactsAccess":
    "Permitir también acceso de solo lectura a Google Contacts. Cambiar esto requiere volver a autorizar.",
  "settings.connectors.components.modal.googleMeetAccess":
    "Permitir también acceso de solo lectura a los registros de conferencias de Google Meet (asistencia, grabaciones, transcripciones y notas inteligentes). Cambiar esto requiere volver a autorizar.",
  "settings.connectors.components.modal.instanceUrl": "URL de la instancia",
  "settings.connectors.components.modal.baseUrl": "URL base",
  "settings.connectors.components.modal.accessToken": "Token de acceso",
  "settings.connectors.components.modal.email": "Correo electrónico",
  "settings.connectors.components.modal.apiToken": "Token de API",
  "settings.connectors.components.modal.saveCredentials": "Guardar credenciales",
  "settings.connectors.components.modal.saveSalesforceCredentials":
    "Guardar credenciales de Salesforce",
  "settings.connectors.components.modal.saveJiraCredentials": "Guardar credenciales de Jira",
  "settings.connectors.components.modal.saveHubSpotCredentials": "Guardar credenciales de HubSpot",
  "settings.connectors.components.modal.saveZendeskCredentials": "Guardar credenciales de Zendesk",
  "settings.connectors.components.modal.accessTokenOptional": "Token de acceso (opcional)",
  "settings.connectors.components.modal.refreshTokenOptional": "Token de actualización (opcional)",
  "settings.connectors.components.modal.saveNamedCredentials": "Guardar credenciales de {name}",
  "settings.connectors.components.modal.failedToSaveCredentials":
    "No se han podido guardar las credenciales",
  "settings.connectors.components.modal.salesforceOAuthFailed": "Error de OAuth de Salesforce",
  "settings.connectors.components.modal.noJiraSites":
    "No se devolvió ningún sitio de Jira para esta cuenta.",
  "settings.connectors.components.modal.jiraOAuthFailed": "Error de OAuth de Jira",
  "settings.connectors.components.modal.hubspotOAuthFailed": "Error de OAuth de HubSpot",
  "settings.connectors.components.modal.zendeskOAuthFailed": "Error de OAuth de Zendesk",
  "settings.connectors.components.modal.googleOAuthFailed": "Error de OAuth de Google",
  "settings.connectors.components.modal.selectJiraSiteFirst":
    "Selecciona un sitio de Jira antes de guardar.",
  "settings.connectors.components.mcpModal.loadingTools": "Cargando herramientas…",
  "settings.connectors.components.mcpModal.noToolsAvailable":
    "Este servidor no ofrece herramientas.",
  "settings.mcp.loadingSettings": "Cargando ajustes de MCP...",
  "settings.mcp.navInstalled": "Instalados",
  "settings.mcp.navBrowseRegistry": "Explorar el registro",
  "settings.mcp.navSecureTunnels": "Túneles seguros",
  "settings.mcp.navSettings": "Ajustes",
  "settings.mcp.unreadableWarning":
    "Los ajustes de los servidores MCP no se han podido leer de forma segura. Los datos cifrados existentes se conservan; los cambios en los servidores están en pausa hasta que se restablezca el acceso o se recuperen los ajustes.",
  "settings.mcp.serversHeading": "Servidores MCP",
  "settings.mcp.checkForUpdates": "Buscar actualizaciones",
  "settings.mcp.checkingUpdates": "Comprobando...",
  "settings.mcp.addServer": "+ Añadir servidor",
  "settings.mcp.serversDescription":
    "Conecta servidores MCP para ampliar CoWork con herramientas adicionales. Las herramientas de los servidores conectados estarán disponibles para el agente de IA.",
  "settings.mcp.browserHostHint":
    "Añade servidores locales personalizados y configura sus credenciales en la aplicación de escritorio. Aquí puedes instalar servidores después de revisar su plan de inicio del registro.",
  "settings.mcp.addServerHeading": "Añadir un servidor MCP nuevo",
  "settings.mcp.editServerHeading": "Editar {name}",
  "settings.mcp.serverFallbackLabel": "servidor",
  "settings.mcp.serverTypeLabel": "Tipo de servidor",
  "settings.mcp.localCommandMode": "Comando local",
  "settings.mcp.remoteOAuthMode": "Remoto (OAuth)",
  "settings.mcp.providerLabel": "Proveedor",
  "settings.mcp.workdayOption": "Herramientas Agent-Ready de Workday",
  "settings.mcp.customOAuthOption": "Otro servidor MCP con OAuth 2.1",
  "settings.mcp.serverName": "Nombre del servidor",
  "settings.mcp.serverNamePlaceholder": "p. ej., Servidor de archivos",
  "settings.mcp.agentGatewayRegion": "Región del gateway de agentes",
  "settings.mcp.agentGatewayRegionHint":
    "El subdominio de tu gateway de agentes, por ejemplo us para us.agent.workday.com. Los tenants de Workday Developer usan odp.",
  "settings.mcp.tenantName": "Nombre del tenant",
  "settings.mcp.tenantPlaceholder": "p. ej. acme_dev1",
  "settings.mcp.mcpUrl": "URL de MCP",
  "settings.mcp.authorizationUrl": "URL de autorización",
  "settings.mcp.tokenUrl": "URL del token",
  "settings.mcp.discoverFromServer": "Descubrir desde el servidor",
  "settings.mcp.noOAuthMetadata": "El servidor no publica metadatos de OAuth.",
  "settings.mcp.discoveryFailed": "Error de descubrimiento: {message}",
  "settings.mcp.identityLabel": "Identidad",
  "settings.mcp.identityDelegateOption":
    "Iniciar sesión como persona (delegado; actúa con los permisos de ese usuario)",
  "settings.mcp.identityAgentKeyOption":
    "Clave de agente (ambiente; JWT bearer, se ejecuta totalmente sin interfaz)",
  "settings.mcp.clientId": "ID de cliente",
  "settings.mcp.clientSecretLabel": "Secreto de cliente (opcional para clientes públicos)",
  "settings.mcp.savedSecretPlaceholder": "Secreto guardado",
  "settings.mcp.keepSavedSecretHint": "Déjalo en blanco para conservar el secreto guardado.",
  "settings.mcp.redirectUri": "URI de redirección",
  "settings.mcp.redirectUriHint":
    "Registra exactamente esta dirección en el proveedor. Déjala vacía para {protocol}://127.0.0.1:18768/oauth/callback. Se admite una dirección de bucle local https y Workday la exige; tu navegador mostrará entonces un aviso de certificado para 127.0.0.1 una vez por inicio de sesión, que debes aceptar para terminar de iniciar sesión.",
  "settings.mcp.agentUserLabel": "Usuario del agente (subject del JWT)",
  "settings.mcp.privateKeyLabel": "Clave privada (PEM)",
  "settings.mcp.privateKeyHint": "Guardada cifrada en este dispositivo.",
  "settings.mcp.privateKeyKeepHint":
    "Déjala en blanco para conservar la clave guardada. Se guarda cifrada en este dispositivo.",
  "settings.mcp.scopesLabel": "Ámbitos (separados por espacios, opcional)",
  "settings.mcp.identityChangeHint":
    "Cambiar la identidad, los endpoints o el cliente cierra la sesión de este servidor; vuelve a iniciar sesión para usar los nuevos ajustes.",
  "settings.mcp.saveAndSignIn": "Guardar e iniciar sesión",
  "settings.mcp.addAndSignIn": "Añadir e iniciar sesión",
  "settings.mcp.adding": "Añadiendo...",
  "settings.mcp.commandLabel": "Comando",
  "settings.mcp.commandPlaceholder": "p. ej., npx -y @modelcontextprotocol/server-filesystem",
  "settings.mcp.commandHint": "El comando para iniciar el servidor MCP",
  "settings.mcp.argumentsLabel": "Argumentos",
  "settings.mcp.argumentsPlaceholder": 'p. ej., "/Users/me/My Documents"',
  "settings.mcp.argumentsHint":
    "Separa los argumentos con espacios. Si uno contiene espacios, escríbelo entre comillas.",
  "settings.mcp.environmentLabel": "Variables de entorno (KEY=value, una por línea)",
  "settings.mcp.addServerButton": "Añadir servidor",
  "settings.mcp.savedListUnavailable": "La lista de servidores MCP guardada no está disponible.",
  "settings.mcp.configurationUnreadable":
    "La configuración cifrada se conserva, pero no se puede leer en esta sesión de la aplicación.",
  "settings.mcp.emptyTitle": "No hay servidores MCP configurados.",
  "settings.mcp.emptyHint":
    "Haz clic en «Añadir servidor» para conectarte a un servidor MCP y ampliar las capacidades de CoWork.",
  "settings.mcp.connecting": "Conectando...",
  "settings.mcp.reconnecting": "Reconectando...",
  "settings.mcp.statusError": "Error",
  "settings.mcp.disconnecting": "Desconectando...",
  "settings.mcp.connect": "Conectar",
  "settings.mcp.toolsAvailable": "{count} herramienta disponible",
  "settings.mcp.toolsAvailableMany": "{count} herramientas disponibles",
  "settings.mcp.dismiss": "Descartar",
  "settings.mcp.updateBadge": "Actualizar",
  "settings.mcp.updateAvailableTitle": "Actualización disponible: {current} → {latest}",
  "settings.mcp.blockedByAdministrator": "Bloqueado por el administrador",
  "settings.mcp.signInAgainTitle":
    "Vuelve a iniciar sesión, por ejemplo después de que cambien las herramientas del servidor",
  "settings.mcp.signingIn": "Iniciando sesión...",
  "settings.mcp.signInAgain": "Iniciar sesión de nuevo",
  "settings.mcp.signIn": "Iniciar sesión",
  "settings.mcp.editServerButton": "Editar",
  "settings.mcp.editSignInSettingsTitle": "Editar los ajustes de inicio de sesión del servidor",
  "settings.mcp.agentSetup": "Configuración del agente",
  "settings.mcp.agentSetupTitle": "Gestionar las skills y herramientas del agente de Workday",
  "settings.mcp.setup": "Configurar",
  "settings.mcp.viewTools": "Ver herramientas",
  "settings.mcp.configure": "Configurar",
  "settings.mcp.configureTitle":
    "Configurar las aprobaciones de herramientas, los argumentos y las variables de entorno",
  "settings.mcp.test": "Probar",
  "settings.mcp.updating": "Actualizando...",
  "settings.mcp.updateTo": "Actualizar a {version}",
  "settings.mcp.updateFromToTitle": "Actualizar de {current} a {latest}",
  "settings.mcp.removeServer": "Eliminar",
  "settings.mcp.testSucceeded": "✓ Conexión correcta ({count} herramientas)",
  "settings.mcp.testFailed": "✗ {error}",
  "settings.mcp.registryHeading": "Registro de servidores MCP",
  "settings.mcp.registryDescription":
    "Explora e instala servidores MCP del registro oficial. Haz clic en un servidor para ver los detalles e instalarlo con un solo clic.",
  "settings.mcp.registryBrowser.searchAria": "Buscar servidores MCP",
  "settings.mcp.registryBrowser.searchPlaceholder": "Buscar servidores...",
  "settings.mcp.registryBrowser.categoryAria": "Categoría de servidor MCP",
  "settings.mcp.registryBrowser.allCategories": "Todas las categorías",
  "settings.mcp.registryBrowser.verifiedOnly": "Solo verificados",
  "settings.mcp.registryBrowser.clearTagFilter": "Borrar el filtro de etiqueta para {tag}",
  "settings.mcp.registryBrowser.searching": "Buscando en el registro MCP…",
  "settings.mcp.registryBrowser.loading": "Cargando el registro MCP…",
  "settings.mcp.registryBrowser.searchFailed": "No se ha podido buscar en el registro MCP.",
  "settings.mcp.registryBrowser.loadFailed": "No se ha podido cargar el registro MCP.",
  "settings.mcp.registryBrowser.tryAgain": "Volver a intentar",
  "settings.mcp.registryBrowser.noMatches":
    "No se han encontrado servidores que coincidan con estos criterios.",
  "settings.mcp.registryBrowser.clearFilters": "Borrar filtros",
  "settings.mcp.registryBrowser.verifiedTitle": "Verificado por los mantenedores de MCP",
  "settings.mcp.registryBrowser.featured": "Destacado",
  "settings.mcp.registryBrowser.byAuthor": "por {author}",
  "settings.mcp.registryBrowser.authorUnknown": "Desconocido",
  "settings.mcp.registryBrowser.toolOne": "{count} herramienta",
  "settings.mcp.registryBrowser.toolsMany": "{count} herramientas",
  "settings.mcp.registryBrowser.installed": "Instalado",
  "settings.mcp.registryBrowser.installing": "Instalando...",
  "settings.mcp.registryBrowser.install": "Instalar",
  "settings.mcp.registryBrowser.details": "Detalles",
  "settings.mcp.registryBrowser.openHomepage": "Abrir la página de inicio de {name}",
  "settings.mcp.registryBrowser.detailsAria": "Detalles del servidor MCP",
  "settings.mcp.registryBrowser.verified": "Verificado",
  "settings.mcp.registryBrowser.closeDetails": "Cerrar los detalles del servidor",
  "settings.mcp.registryBrowser.versionLabel": "Versión:",
  "settings.mcp.registryBrowser.authorLabel": "Autor:",
  "settings.mcp.registryBrowser.licenseLabel": "Licencia:",
  "settings.mcp.registryBrowser.licenseNotSpecified": "No especificada",
  "settings.mcp.registryBrowser.transportLabel": "Transporte:",
  "settings.mcp.registryBrowser.installMethodLabel": "Método de instalación:",
  "settings.mcp.registryBrowser.commandLabel": "Comando:",
  "settings.mcp.registryBrowser.requiredEnvLabel": "Variables de entorno obligatorias:",
  "settings.mcp.registryBrowser.envDefault": "(predeterminado: {value})",
  "settings.mcp.registryBrowser.availableTools": "Herramientas disponibles ({count})",
  "settings.mcp.registryBrowser.alreadyInstalled": "Ya instalado",
  "settings.mcp.registryBrowser.installServer": "Instalar servidor",
  "settings.mcp.registryBrowser.viewSource": "Ver código fuente",
  "settings.mcp.registryBrowser.installFailed": "No se pudo instalar {name}: {message}",
  "settings.mcp.registryBrowser.prepareFailed": "No se pudo preparar {name}: {message}",
  "settings.mcp.registryBrowser.installationFailed": "Error en la instalación de MCP.",
  "settings.mcp.registryBrowser.categories.communication": "Comunicación",
  "settings.mcp.registryBrowser.categories.creative": "Creatividad",
  "settings.mcp.registryBrowser.categories.crm": "CRM",
  "settings.mcp.registryBrowser.categories.database": "Base de datos",
  "settings.mcp.registryBrowser.categories.devtools": "Herramientas de desarrollo",
  "settings.mcp.registryBrowser.categories.enterprise": "Empresa",
  "settings.mcp.registryBrowser.categories.finance": "Finanzas",
  "settings.mcp.registryBrowser.categories.legal": "Legal",
  "settings.mcp.registryBrowser.categories.productivity": "Productividad",
  "settings.mcp.registryBrowser.categories.reasoning": "Razonamiento",
  "settings.mcp.registryBrowser.categories.testing": "Pruebas",
  "settings.mcp.tunnelsHeading": "Túneles MCP seguros",
  "settings.mcp.addTunnel": "+ Añadir túnel",
  "settings.mcp.tunnelsDescription":
    "Expón herramientas MCP locales seleccionadas mediante un relé de CoWork de solo salida. No se abre ningún puerto público en este equipo.",
  "settings.mcp.addTunnelHeading": "Añadir un túnel MCP seguro",
  "settings.mcp.tunnelName": "Nombre del túnel",
  "settings.mcp.relayUrl": "URL del relé",
  "settings.mcp.targetLabel": "Destino",
  "settings.mcp.targetCoworkHost": "Host MCP de CoWork",
  "settings.mcp.targetPrivateHttp": "URL MCP HTTP privada",
  "settings.mcp.targetUrl": "URL de destino",
  "settings.mcp.clientToken": "Token de cliente",
  "settings.mcp.clientTokenPlaceholder": "Pega el token de cliente del relé",
  "settings.mcp.callerToken": "Token del llamador",
  "settings.mcp.callerTokenPlaceholder":
    "Opcional: pega el token del llamador del relé como referencia local",
  "settings.mcp.allowedTools": "Herramientas permitidas",
  "settings.mcp.allowedToolsPlaceholder":
    "Un nombre de herramienta por línea. Déjalo vacío para permitirlas todas.",
  "settings.mcp.readOnlyMode": "Modo de solo lectura",
  "settings.mcp.addTunnelButton": "Añadir túnel",
  "settings.mcp.noTunnels": "No hay túneles MCP seguros configurados.",
  "settings.mcp.allowedToolsCount": "{count} herramientas permitidas",
  "settings.mcp.allToolsAllowed": "Todas las herramientas MCP permitidas",
  "settings.mcp.readOnlySuffix": " · solo lectura",
  "settings.mcp.stopTunnel": "Detener",
  "settings.mcp.startTunnel": "Iniciar",
  "settings.mcp.tunnelStateStopped": "Detenido",
  "settings.mcp.tunnelStateConnecting": "Conectando",
  "settings.mcp.tunnelStateConnected": "Conectado",
  "settings.mcp.tunnelStateReconnecting": "Reconectando",
  "settings.mcp.tunnelStateError": "Error",
  "settings.mcp.configurationHeading": "Configuración de MCP",
  "settings.mcp.autoConnectLabel": "Conectar automáticamente a los servidores activados al iniciar",
  "settings.mcp.toolNamePrefix": "Prefijo de los nombres de herramientas",
  "settings.mcp.toolNamePrefixHint":
    'Prefijo que se añade a los nombres de las herramientas MCP para evitar conflictos con las herramientas integradas. Por ejemplo, una herramienta llamada "read_file" pasa a ser "{prefix}read_file".',
  "settings.mcp.maxReconnectAttempts": "Intentos máximos de reconexión",
  "settings.mcp.maxReconnectAttemptsHint":
    "Número de veces que se intenta reconectar si un servidor se desconecta de forma inesperada.",
  "settings.mcp.reconnectDelay": "Retardo de reconexión (ms)",
  "settings.mcp.reconnectDelayHint":
    "Retardo base entre intentos de reconexión (usa retroceso exponencial).",
  "settings.mcp.toolsFrom": "Herramientas de {name}",
  "settings.mcp.closeTools": "Cerrar herramientas",
  "settings.mcp.loadingTools": "Cargando herramientas…",
  "settings.mcp.tryAgain": "Volver a intentar",
  "settings.mcp.noToolsAvailable": "Este servidor no ofrece herramientas.",
  "settings.mcp.refreshTools": "Actualizar herramientas",
  "settings.mcp.askedAgain": "Se ha vuelto a preguntar a {name}: {count} herramientas.",
  "settings.mcp.toolsList.summary":
    "{offered} de {total} ofrecidas al agente. Desactiva una para que el agente no pueda verla ni llamarla.",
  "settings.mcp.toolsList.offerTool": "Ofrecer {toolName} al agente",
  "settings.mcp.toolsList.parameters": "Parámetros: ",
  "settings.mcp.rulesField.label": "Reglas para {serverName}",
  "settings.mcp.rulesField.placeholder": "Never delete tickets\nOnly post in #sales",
  "settings.mcp.rulesField.hint":
    "Una por línea. El agente las sigue con cada herramienta de aquí, y cualquier acción que pueda cambiar algo te pregunta primero mostrando estas reglas.",
  "settings.mcp.configureServerHeading": "Configurar servidor",
  "settings.mcp.configureMcpServerLabel": "Configurar servidor MCP",
  "settings.mcp.toolApprovals": "Aprobaciones de herramientas",
  "settings.mcp.approvalAuto": "Automático",
  "settings.mcp.approvalWrites": "Preguntar antes de escribir",
  "settings.mcp.approvalPrompt": "Preguntar antes de cada llamada",
  "settings.mcp.approvalApprove": "Permitir sin preguntar",
  "settings.mcp.approvalHint":
    "Automático permite las herramientas de solo lectura y sigue el acceso completo para las demás llamadas. Las reglas del espacio de trabajo y las restricciones del administrador siguen aplicándose.",
  "settings.mcp.reviewedToolsLabel": "Herramientas revisadas para Plan y Analyze",
  "settings.mcp.reviewedToolsHint":
    "Introduce un nombre exacto de herramienta del servidor por línea después de verificar que solo lee datos. Las aprobaciones de herramientas existentes se siguen aplicando. Los cambios en el inicio o el destino del servidor borran esta lista, así que revisa las herramientas de nuevo después de guardar esos cambios.",
  "settings.mcp.allowedPaths": "Rutas permitidas",
  "settings.mcp.allowedPathsDescription":
    "El servidor de sistema de archivos solo puede acceder a estos directorios. Añade las carpetas que quieras permitir.",
  "settings.mcp.noPathsConfigured": "No hay rutas configuradas. Añade al menos una carpeta.",
  "settings.mcp.removePath": "Quitar ruta",
  "settings.mcp.addFolder": "Añadir carpeta",
  "settings.mcp.commandArguments": "Argumentos del comando",
  "settings.mcp.commandArgumentsPlaceholder": "p. ej., postgresql://user:pass@localhost/db",
  "settings.mcp.commandArgumentsDescription":
    "Argumentos que se pasan al comando del servidor, separados por espacios. Si uno contiene espacios, escríbelo entre comillas. Para PostgreSQL, introduce aquí la URL de la base de datos.",
  "settings.mcp.environmentVariables": "Variables de entorno",
  "settings.mcp.environmentVariablesDescription":
    "Una variable por línea en formato KEY=value. Ejemplos: BRAVE_API_KEY, GITHUB_PERSONAL_ACCESS_TOKEN",
  "settings.mcp.saveConfiguration": "Guardar configuración",
  "settings.mcp.actions.saving": "Guardando...",
  "settings.mcp.actions.save": "Guardar",
  "settings.mcp.actions.testing": "Probando...",
  "settings.mcp.actions.disconnect": "Desconectar",
  "settings.mcp.actions.testConnection": "Probar conexión",
  "settings.mcp.actions.saveSettings": "Guardar ajustes",
  "settings.mcp.cancel": "Cancelar",
  "settings.mcp.confirmRemoveTunnel": "¿Eliminar este túnel MCP seguro?",
  "settings.mcp.confirmRemoveServer": "¿Seguro que quieres eliminar este servidor?",
  "settings.mcp.signInFailed": "Error al iniciar sesión",
  "settings.mcp.connectionFailed": "Error al conectar",
  "settings.mcp.rateLimitedRetrySeconds":
    "Límite de peticiones superado. Inténtalo de nuevo en {seconds} segundos.",
  "settings.mcp.serverNotConnected": "Ese servidor no está conectado.",
  "settings.mcp.disconnectFailed": "Error al desconectar",
  "settings.mcp.couldNotLoadTools": "No se han podido cargar las herramientas de este servidor.",
  "settings.mcp.couldNotChangeTool": "No se ha podido cambiar esa herramienta.",
  "settings.mcp.couldNotSaveRules": "No se han podido guardar las reglas.",
  "settings.mcp.couldNotRefreshTools": "No se han podido actualizar las herramientas.",
  "settings.mcp.failedToAddServer": "No se ha podido añadir el servidor: {message}",
  "settings.mcp.failedToSaveServer": "No se ha podido guardar el servidor: {message}",
  "settings.mcp.failedToUpdateServer": "No se ha podido actualizar el servidor: {message}",
  "settings.mcp.failedToSaveSettings": "No se han podido guardar los ajustes: {message}",
  "settings.mcp.failedToCheckUpdates": "No se han podido buscar actualizaciones: {message}",
  "settings.mcp.failedToAddTunnel": "No se ha podido añadir el túnel: {message}",
  "settings.mcp.failedToStartTunnel": "No se ha podido iniciar el túnel: {message}",
  "settings.mcp.failedToStopTunnel": "No se ha podido detener el túnel: {message}",
  "settings.mcp.failedToRemoveTunnel": "No se ha podido eliminar el túnel: {message}",
  "settings.mcp.failedToRemoveServer": "No se ha podido eliminar el servidor: {message}",
  "settings.mcp.allServersUpToDate": "¡Todos los servidores MCP están actualizados!",
  "settings.mcp.serverUpdated": "Servidor actualizado correctamente.",
  "settings.mcp.launchPlan.reviewInstallHeading": "Revisar la instalación del servidor MCP",
  "settings.mcp.launchPlan.reviewUpdateHeading": "Revisar la actualización del servidor MCP",
  "settings.mcp.launchPlan.cancel": "Cancelar la revisión del plan de inicio",
  "settings.mcp.launchPlan.installIntro":
    "Instalar {name} guardará esta configuración de inicio en el host conectado. Revisa el comando y los argumentos exactos antes de continuar.",
  "settings.mcp.launchPlan.updateIntro":
    "Actualizar {name} guardará esta configuración de inicio en el host conectado. Revisa el comando y los argumentos exactos antes de continuar.",
  "settings.mcp.launchPlan.publisher": "Editor",
  "settings.mcp.launchPlan.publisherUnknown": "Desconocido",
  "settings.mcp.launchPlan.transport": "Transporte",
  "settings.mcp.launchPlan.command": "Comando",
  "settings.mcp.launchPlan.arguments": "Argumentos",
  "settings.mcp.launchPlan.argumentsNone": "(ninguno)",
  "settings.mcp.launchPlan.environmentKeys": "Claves de entorno",
  "settings.mcp.launchPlan.envValuesOnHost": "(los valores se quedan en el host)",
  "settings.mcp.launchPlan.serverUrl": "URL del servidor",
  "settings.mcp.launchPlan.expiresHint":
    "Esta aprobación caduca a las {time} y solo se aplica al plan de inicio mostrado arriba. Un plan del registro modificado requiere una nueva revisión.",
  "settings.mcp.launchPlan.cancelButton": "Cancelar",
  "settings.mcp.launchPlan.busyInstall": "Instalando...",
  "settings.mcp.launchPlan.busyUpdate": "Actualizando...",
  "settings.mcp.launchPlan.approveInstall": "Aprobar e instalar",
  "settings.mcp.launchPlan.approveUpdate": "Aprobar y actualizar",
  "settings.extensions.extensionEnabled": 'Extensión "{name}" activada',
  "settings.extensions.failedToEnableExtension": "No se pudo activar la extensión",
  "settings.extensions.extensionDisabled": 'Extensión "{name}" desactivada',
  "settings.extensions.failedToDisableExtension": "No se pudo desactivar la extensión",
  "settings.extensions.extensionReloaded": 'Extensión "{name}" recargada',
  "settings.extensions.failedToReloadExtension": "No se pudo recargar la extensión",
  "settings.extensions.extensionsDiscovered": "Extensiones detectadas y cargadas",
  "settings.extensions.tunnelStarted": "Túnel iniciado: {url}",
  "settings.extensions.failedToStartTunnel": "No se pudo iniciar el túnel",
  "settings.extensions.tunnelStopped": "Túnel detenido",
  "settings.extensions.failedToStopTunnel": "No se pudo detener el túnel",
  "settings.extensions.loadingExtensions": "Cargando extensiones...",
  "settings.extensions.extensionsHeading": "Extensiones",
  "settings.extensions.extensionsDescription":
    "Gestiona las extensiones instaladas que añaden nuevos canales, herramientas e integraciones.",
  "settings.extensions.stateLoading": "Cargando",
  "settings.extensions.scanning": "Analizando...",
  "settings.extensions.scanForExtensions": "Buscar extensiones",
  "settings.extensions.scanHint": "Busca nuevos plugins en los directorios de extensiones",
  "settings.extensions.noExtensionsInstalled": "No hay extensiones instaladas",
  "settings.extensions.extensionsCanBeInstalledIn": "Las extensiones se pueden instalar en:",
  "settings.extensions.manifestHintBefore": "Cada extensión debe tener un",
  "settings.extensions.manifestHintAfter": "como archivo de manifiesto.",
  "settings.extensions.byAuthor": "por",
  "settings.extensions.disable": "Desactivar",
  "settings.extensions.enable": "Activar",
  "settings.extensions.reload": "Recargar",
  "settings.extensions.webhookTunnelHeading": "Túnel de webhook",
  "settings.extensions.webhookTunnelDescription":
    "Crea una URL pública para canales basados en webhooks (Telegram, Discord, Slack).",
  "settings.extensions.running": "En ejecución",
  "settings.extensions.starting": "Iniciando...",
  "settings.extensions.error": "Error",
  "settings.extensions.stopped": "Detenido",
  "settings.extensions.urlLabel": "URL:",
  "settings.extensions.providerLabel": "Proveedor:",
  "settings.extensions.errorLabel": "Error:",
  "settings.extensions.tunnelProviderLabel": "Proveedor del túnel",
  "settings.extensions.tunnelProviderHint":
    "ngrok requiere una cuenta para URLs persistentes. localtunnel es gratis pero menos fiable.",
  "settings.extensions.localPortLabel": "Puerto local",
  "settings.extensions.localPortHint":
    "El puerto local que se va a tunelizar (predeterminado: 3000)",
  "settings.extensions.ngrokAuthTokenLabel": "Token de autenticación de ngrok (opcional)",
  "settings.extensions.ngrokAuthTokenPlaceholder": "Tu token de autenticación de ngrok",
  "settings.extensions.getAuthTokenFrom": "Obtén tu token de autenticación en",
  "settings.extensions.ngrokDashboard": "el panel de ngrok",
  "settings.extensions.stopping": "Deteniendo...",
  "settings.extensions.stopTunnel": "Detener túnel",
  "settings.extensions.startTunnel": "Iniciar túnel",
  "settings.extensions.manifestHint":
    "Cada extensión debe tener un {manifest} como archivo de manifiesto.",
  "settings.extensions.warpStatusLabel": "Estado:",
  "settings.extensions.stateActive": "Activa",
  "settings.extensions.stateRegistered": "Registrada",
  "settings.extensions.stateLoaded": "Cargada",
  "settings.extensions.stateError": "Error",
  "settings.extensions.stateDisabled": "Desactivada",
  "settings.extensions.typeChannel": "Canal",
  "settings.extensions.typeTool": "Herramienta",
  "settings.extensions.typeProvider": "Proveedor",
  "settings.extensions.typeIntegration": "Integración",
  "settings.extensions.typePack": "Paquete",
  "settings.storage.common.statusMissingToken": "Falta el token",
  "settings.storage.common.statusMissingKey": "Falta la clave",
  "settings.storage.common.statusConfigured": "Configurado",
  "settings.storage.common.statusNotConnected": "No conectado",
  "settings.storage.common.statusTokenNotConfigured": "Token de acceso no configurado",
  "settings.storage.common.statusKeyNotConfigured": "Clave de API no configurada",
  "settings.storage.common.statusConnectedTo": "Conectado a {name}",
  "settings.storage.common.statusChecking": "Comprobando...",
  "settings.storage.common.statusCheckingEllipsis": "Comprobando…",
  "settings.storage.common.refreshStatus": "Actualizar estado",
  "settings.storage.common.enableIntegration": "Activar integración",
  "settings.storage.common.accessToken": "Token de acceso",
  "settings.storage.common.apiKey": "Clave de API",
  "settings.storage.common.timeoutMs": "Tiempo de espera (ms)",
  "settings.storage.common.connectionFailedPrefix": "Error de conexión: ",
  "settings.storage.common.failedToTestConnection": "No se pudo probar la conexión",
  "settings.storage.common.quickUsage": "Uso rápido",
  "settings.storage.common.setupTips": "Consejos de configuración",
  "settings.storage.common.connectedAs": "Conectado como {name}",
  "settings.storage.common.statusCheckPrefix": "Comprobación de estado: ",
  "settings.storage.common.connected": "Conectado",
  "settings.storage.box.loadingSettings": "Cargando ajustes de Box...",
  "settings.storage.box.connectHeading": "Conectar Box",
  "settings.storage.box.description":
    "Conecta el agente a Box con OAuth o un token de acceso. La herramienta nativa `box_action` gestiona operaciones básicas de archivos; Box MCP alojado añade Box AI, Hubs, citas y el conjunto completo de herramientas de Box.",
  "settings.storage.box.openBoxConsole": "Abrir la consola de Box",
  "settings.storage.box.boxMcpSetup": "Configuración de Box MCP",
  "settings.storage.box.boxMcpPrefix": "Box MCP: ",
  "settings.storage.box.boxMcpConnected": "Box MCP está conectado.",
  "settings.storage.box.accessTokenPlaceholder": "Token de acceso de Box",
  "settings.storage.box.accessTokenHint":
    "Usa un token de desarrollador o un token de acceso OAuth con los permisos requeridos.",
  "settings.storage.box.oauthClientIdLabel": "ID de cliente OAuth",
  "settings.storage.box.oauthClientIdPlaceholder":
    "ID de cliente de credenciales de integración de Box",
  "settings.storage.box.oauthClientSecretLabel": "Secreto de cliente OAuth",
  "settings.storage.box.oauthClientSecretPlaceholder":
    "Secreto de cliente de credenciales de integración de Box",
  "settings.storage.box.oauthRedirectHintBefore": "En la consola de administración de Box, añade ",
  "settings.storage.box.oauthRedirectHintAfter":
    " a las URI de redirección de la app antes de iniciar OAuth.",
  "settings.storage.box.oauthScopesLabel": "Ámbitos de OAuth",
  "settings.storage.box.oauthScopesHintBefore": "Añade ",
  "settings.storage.box.oauthScopesHintAfter": " solo cuando tu plan de Box admita Doc Gen.",
  "settings.storage.box.openingBox": "Abriendo Box...",
  "settings.storage.box.connectWithBoxOAuth": "Conectar con Box OAuth",
  "settings.storage.box.enableHostedBoxMcp": "Activar Box MCP alojado",
  "settings.storage.box.hostedMcpHintBefore": "Usa ",
  "settings.storage.box.hostedMcpHintAfter":
    " para Box AI, Hubs, búsqueda, citas y operaciones avanzadas de Box. Al guardar se reconecta el servidor MCP.",
  "settings.storage.box.oauthClientIdSecretFirst":
    "Introduce primero el ID de cliente y el secreto de cliente de Box OAuth.",
  "settings.storage.box.boxConnectedMcpFailed":
    "Box conectado, pero Box MCP no pudo conectar: {error}",
  "settings.storage.box.boxOauthFailed": "Error en Box OAuth",
  "settings.storage.box.brainHeading": "Box Brain",
  "settings.storage.box.brainDescription":
    "Mantén un índice local y limitado de la empresa desde una carpeta de Box. Los archivos modificados se sincronizan de forma incremental y se citan con sus URL de Box. Nada se promociona automáticamente a memoria curada.",
  "settings.storage.box.brainEnabled": "Activado",
  "settings.storage.box.brainOff": "Desactivado",
  "settings.storage.box.brainEnableSync":
    "Activar sincronización en segundo plano del cerebro de empresa",
  "settings.storage.box.brainEnableSyncHint":
    "Es opcional. Lee Box a través de MCP alojado y solo escribe memoria local privada; nunca escribe de vuelta en Box.",
  "settings.storage.box.brainWorkspaceLabel": "Espacio de trabajo del índice local",
  "settings.storage.box.brainNoWorkspace":
    "No hay ningún espacio de trabajo no temporal disponible",
  "settings.storage.box.brainWorkspaceHint":
    "Las memorias importadas de Box siguen disponibles para otros espacios de trabajo mediante el recuerdo importado global, mientras que este espacio de trabajo es el dueño de la fuente y del estado de sincronización.",
  "settings.storage.box.brainFolderIdLabel": "ID de carpeta de Box",
  "settings.storage.box.brainFolderIdPlaceholder": "0 (raíz de Box)",
  "settings.storage.box.brainFolderIdHintBefore": "Usa ",
  "settings.storage.box.brainFolderIdHintAfter":
    " para la raíz de Box o pega un ID de carpeta específico.",
  "settings.storage.box.brainSyncIntervalLabel": "Intervalo de sincronización (minutos)",
  "settings.storage.box.brainSyncIntervalHint":
    "Mínimo 5 minutos; la primera ejecución comienza después de que CoWork se conecte a Box MCP.",
  "settings.storage.box.brainMaxItemsLabel": "Máximo de archivos por ejecución",
  "settings.storage.box.brainIndexContentLabel": "Indexar texto de documentos",
  "settings.storage.box.brainIndexContentHint":
    "Cuando está desactivado, el índice solo conserva metadatos y enlaces de origen. Los archivos grandes están limitados y nunca se descargan como binarios arbitrarios.",
  "settings.storage.box.brainUseAiSummariesLabel": "Usar resúmenes de Box AI",
  "settings.storage.box.brainUseAiSummariesHint":
    "Usa Box AI cuando esté disponible y después recurre al contenido del archivo de Box. Las llamadas de IA están espaciadas y limitadas por ejecución.",
  "settings.storage.box.brainMaxCharsLabel": "Texto máximo por archivo",
  "settings.storage.box.brainDreamingLabel": "Ejecutar pasada de revisión de Dreaming",
  "settings.storage.box.brainDreamingHint":
    "Después de una sincronización, los archivos nuevos o modificados pueden desencadenar una ejecución de Dreaming que registra notas candidatas (conflictos, políticas obsoletas, flujos de trabajo, bucles abiertos). Todavía no hay pantalla de revisión para estos candidatos y nunca se promocionan automáticamente a memoria.",
  "settings.storage.box.brainSyncing": "Sincronizando Box Brain...",
  "settings.storage.box.brainSyncNow": "Sincronizar Box Brain ahora",
  "settings.storage.box.brainRefreshStatus": "Actualizar estado de Brain",
  "settings.storage.box.brainErrorPrefix": "Box Brain: ",
  "settings.storage.box.brainLastRun": "Última ejecución: ",
  "settings.storage.box.brainIndexed": " · indexados ",
  "settings.storage.box.brainUnchanged": " · sin cambios ",
  "settings.storage.box.brainDeleted": " · eliminados ",
  "settings.storage.box.brainErrorSuffix": " · error: ",
  "settings.storage.box.brainMcpNotConnectedHint":
    "Conecta y guarda Box MCP alojado arriba antes de iniciar el índice en segundo plano.",
  "settings.storage.box.brainSyncFailed": "Error en la sincronización de Box Brain",
  "settings.storage.box.brainNoWorkspaceError":
    "Crea o selecciona un espacio de trabajo no temporal antes de sincronizar Box Brain.",
  "settings.storage.box.notRunYet": "Aún no se ha ejecutado",
  "settings.storage.dropbox.loadingSettings": "Cargando ajustes de Dropbox...",
  "settings.storage.dropbox.connectHeading": "Conectar Dropbox",
  "settings.storage.dropbox.description":
    "Conecta el agente a Dropbox usando un token de acceso, y después usa la herramienta integrada `dropbox_action` para buscar y gestionar archivos.",
  "settings.storage.dropbox.openAppConsole": "Abrir la consola de apps de Dropbox",
  "settings.storage.dropbox.accessTokenPlaceholder": "Token de acceso de Dropbox",
  "settings.storage.dropbox.accessTokenHint":
    "Usa un token con permisos files.content.read/write o de acceso completo.",
  "settings.storage.googleWorkspace.loadingSettings": "Cargando ajustes de Google...",
  "settings.storage.googleWorkspace.connectHeading": "Conectar Gmail",
  "settings.storage.googleWorkspace.description":
    "Empieza con acceso solo a Gmail para buscar en la bandeja de entrada, leer hilos, redactar borradores, enviar, gestionar etiquetas y flujo de trabajo del Agente de Bandeja de Entrada. Esta misma conexión se puede ampliar a acceso completo de Google Workspace para Drive, Calendar, Docs, Sheets, Slides, Tasks y Chat.",
  "settings.storage.googleWorkspace.gmailAccountsLabel": "Cuentas de Gmail",
  "settings.storage.googleWorkspace.activeAccount": "Cuenta activa",
  "settings.storage.googleWorkspace.connectedAccount": "Cuenta conectada",
  "settings.storage.googleWorkspace.useAccount": "Usar",
  "settings.storage.googleWorkspace.removeAccount": "Eliminar",
  "settings.storage.googleWorkspace.connectionTypeLabel": "Tipo de conexión",
  "settings.storage.googleWorkspace.gmailOnly": "Solo Gmail",
  "settings.storage.googleWorkspace.fullWorkspace": "Workspace completo",
  "settings.storage.googleWorkspace.gmailOnlyRequiresOAuthClient":
    "Solo Gmail requiere un cliente OAuth",
  "settings.storage.googleWorkspace.connectionTypeHintNoClient":
    "Solo Gmail no está disponible temporalmente mientras la verificación de OAuth está en curso. Usa Workspace completo con un cliente OAuth personalizado, o configura tu propio ID de cliente abajo.",
  "settings.storage.googleWorkspace.connectionTypeHintWithClient":
    "Solo Gmail solicita ámbitos de Gmail. Workspace completo también solicita ámbitos de Drive, Calendar, Docs, Sheets, Slides, Tasks y Chat.",
  "settings.storage.googleWorkspace.gmailNotConnected": "Gmail no está conectado",
  "settings.storage.googleWorkspace.oauthCredentialsSavedNotConnected":
    "Las credenciales de OAuth están guardadas pero no conectadas",
  "settings.storage.googleWorkspace.missingScopesPrefix": "Ámbitos faltantes: ",
  "settings.storage.googleWorkspace.oauthErrorPrefix": "Error de OAuth: ",
  "settings.storage.googleWorkspace.linkCopiedHint":
    "Enlace copiado. Pégalo en tu navegador para autorizar; este panel se actualiza después de iniciar sesión.",
  "settings.storage.googleWorkspace.copyAuthLinkTitle":
    "Generar una URL de OAuth y copiarla al portapapeles",
  "settings.storage.googleWorkspace.generating": "Generando...",
  "settings.storage.googleWorkspace.linkCopied": "Enlace copiado",
  "settings.storage.googleWorkspace.copyAuthLink": "Copiar enlace de autenticación",
  "settings.storage.googleWorkspace.connecting": "Conectando...",
  "settings.storage.googleWorkspace.addAccount": "Añadir cuenta de {mode}",
  "settings.storage.googleWorkspace.connectMode": "Conectar {mode}",
  "settings.storage.googleWorkspace.advancedOAuthSetup": "Configuración avanzada de OAuth",
  "settings.storage.googleWorkspace.advancedDescriptionOfficial":
    "Esta compilación usa automáticamente el cliente oficial de Google OAuth de CoWork. Usa esta sección solo para compilaciones autoalojadas o un proyecto personalizado de Google Cloud.",
  "settings.storage.googleWorkspace.advancedDescriptionNoOfficial":
    "Esta compilación no incluye el cliente oficial de Google OAuth de CoWork. Añade un ID de cliente de Google OAuth personalizado para desarrollo o uso autoalojado.",
  "settings.storage.googleWorkspace.openGoogleCloudConsole": "Abrir la consola de Google Cloud",
  "settings.storage.googleWorkspace.setupStep1": "Crea o selecciona un proyecto de Google Cloud.",
  "settings.storage.googleWorkspace.setupStep2Before": "Habilita las API: ",
  "settings.storage.googleWorkspace.setupStep2Gmail": "Gmail API",
  "settings.storage.googleWorkspace.setupStep2Middle":
    " para Solo Gmail. Para Workspace completo, habilita también",
  "settings.storage.googleWorkspace.setupStep2After":
    "las API de Drive, Calendar, Docs, Sheets, Slides, Tasks y Chat.",
  "settings.storage.googleWorkspace.setupStep3":
    "Configura la pantalla de consentimiento de OAuth. Si la app está en modo de prueba, añade cada cuenta de Gmail que quieras conectar como usuario de prueba.",
  "settings.storage.googleWorkspace.setupStep4Before":
    "Crea un ID de cliente de OAuth. Para compilaciones de escritorio, usa ",
  "settings.storage.googleWorkspace.setupStep4Desktop": "App de escritorio",
  "settings.storage.googleWorkspace.setupStep4Middle":
    ". Si usas un cliente web para desarrollo local, añade esta URI de redirección:",
  "settings.storage.googleWorkspace.setupStep5":
    "Pega el ID de cliente abajo. El secreto de cliente es opcional y debe dejarse en blanco para clientes de escritorio.",
  "settings.storage.googleWorkspace.clientIdLabel": "ID de cliente",
  "settings.storage.googleWorkspace.clientIdPlaceholder": "ID de cliente de Google OAuth",
  "settings.storage.googleWorkspace.clientSecretLabel": "Secreto de cliente (opcional)",
  "settings.storage.googleWorkspace.clientSecretPlaceholder": "Secreto de cliente de Google OAuth",
  "settings.storage.googleWorkspace.googleAccountEmailLabel": "Correo de cuenta de Google",
  "settings.storage.googleWorkspace.googleAccountEmailPlaceholder": "tu@gmail.com",
  "settings.storage.googleWorkspace.googleAccountEmailHint":
    "Opcional. Preselecciona esta cuenta en la página de inicio de sesión de Google.",
  "settings.storage.googleWorkspace.scopesLabel": "Ámbitos",
  "settings.storage.googleWorkspace.scopesHint":
    "Ámbitos separados por espacios usados durante OAuth.",
  "settings.storage.googleWorkspace.accessTokenPlaceholder":
    "Se rellena automáticamente después de OAuth",
  "settings.storage.googleWorkspace.refreshTokenLabel": "Token de actualización",
  "settings.storage.googleWorkspace.refreshTokenPlaceholder":
    "Se rellena automáticamente después de OAuth",
  "settings.storage.googleWorkspace.tokenExpiresAtLabel": "El token expira en (ms)",
  "settings.storage.googleWorkspace.ensureOAuthClientMessage":
    "{action} necesita el cliente oficial de Google OAuth de CoWork o un ID de cliente de Google OAuth personalizado en la configuración avanzada.",
  "settings.storage.googleWorkspace.connectAction": "Conectar {mode}",
  "settings.storage.googleWorkspace.copyAuthLinkAction": "Copiar enlace de autenticación de {mode}",
  "settings.storage.googleWorkspace.oauthFailed": "Error de OAuth de {mode}",
  "settings.storage.googleWorkspace.failedToGenerateOAuthLink":
    "No se pudo generar el enlace de OAuth",
  "settings.storage.googleWorkspace.failedToTestConnection": "No se pudo probar la conexión",
  "settings.storage.memoryHub.loadingSettings": "Cargando ajustes de memoria...",
  "settings.storage.memoryHub.loadError": "No se pudieron cargar los ajustes de memoria.",
  "settings.storage.memoryHub.retry": "Reintentar",
  "settings.storage.memoryHub.heading": "Memoria",
  "settings.storage.memoryHub.noWorkspaces": "No se encontraron espacios de trabajo.",
  "settings.storage.memoryHub.workspaceLabel": "Espacio de trabajo",
  "settings.storage.memoryHub.memoryViewsAriaLabel": "Vistas de memoria",
  "settings.storage.memoryHub.tabKnowledge": "Lo que CoWork sabe",
  "settings.storage.memoryHub.tabReview": "Revisión",
  "settings.storage.memoryHub.tabSources": "Fuentes",
  "settings.storage.memoryHub.tabHealth": "Estado",
  "settings.storage.memoryHub.tabSettings": "Ajustes",
  "settings.storage.memoryHub.pendingBadgeAriaLabel": "{count} pendientes",
  "settings.storage.memoryHub.dismiss": "Descartar",
  "settings.storage.memoryHub.botWorkspaceUnavailable":
    "El espacio de trabajo abierto desde este bot ya no está disponible. Selecciona un espacio de trabajo para continuar.",
  "settings.storage.memoryHub.botOwnMemoryHint":
    "La memoria propia de {botName} está en Bots abajo. Todo lo demás aquí es tu memoria personal y del espacio de trabajo, compartida por cada conversación en este espacio de trabajo.",
  "settings.storage.memoryHub.botContextHint":
    "Contexto del espacio de trabajo abierto desde {botName}. Este Hub también incluye contexto privado visible para ti. Los registros del espacio de trabajo sin una fuente de bot registrada son contexto compartido del espacio de trabajo.",
  "settings.storage.notion.loadingSettings": "Cargando ajustes de Notion...",
  "settings.storage.notion.connectHeading": "Conectar Notion",
  "settings.storage.notion.description":
    "Conecta el agente a Notion usando una clave de API de integración, y después usa la herramienta integrada `notion_action` para buscar, leer y actualizar páginas o fuentes de datos.",
  "settings.storage.notion.openIntegrations": "Abrir Integraciones",
  "settings.storage.notion.apiKeyHintBefore":
    "Crea una integración y copia la clave que empieza por",
  "settings.storage.notion.apiKeyHintMiddle": "o",
  "settings.storage.notion.apiKeyHintAfter": ".",
  "settings.storage.notion.notionVersionLabel": "Versión de Notion",
  "settings.storage.notion.notionVersionHint":
    "Usa la última versión de la API salvo que el soporte pida fijarla.",
  "settings.storage.notion.setupTip1": "Crea una integración y copia su clave de API.",
  "settings.storage.notion.setupTip2":
    "Comparte las páginas o bases de datos de destino con la integración.",
  "settings.storage.notion.setupTip3": "Guarda los ajustes y haz clic en «Probar conexión».",
  "settings.storage.onedrive.loadingSettings": "Cargando ajustes de OneDrive...",
  "settings.storage.onedrive.connectHeading": "Conectar OneDrive",
  "settings.storage.onedrive.description":
    "Conecta el agente a OneDrive usando un token de acceso de Microsoft Graph, y después usa la herramienta integrada `onedrive_action` para buscar y gestionar archivos.",
  "settings.storage.onedrive.openAzurePortal": "Abrir Azure Portal",
  "settings.storage.onedrive.accessTokenPlaceholder": "Token de acceso de Microsoft Graph",
  "settings.storage.onedrive.accessTokenHint":
    "Usa un token de acceso con permiso Files.ReadWrite o Files.Read.",
  "settings.storage.onedrive.driveIdLabel": "ID de unidad (opcional)",
  "settings.storage.onedrive.driveIdPlaceholder": "Predeterminado: /me/drive",
  "settings.storage.onedrive.driveIdHint": "Déjalo en blanco para usar tu unidad predeterminada.",
  "settings.storage.sharepoint.loadingSettings": "Cargando ajustes de SharePoint...",
  "settings.storage.sharepoint.connectHeading": "Conectar SharePoint",
  "settings.storage.sharepoint.description":
    "Conecta el agente a SharePoint usando un token de acceso de Microsoft Graph, y después usa la herramienta integrada `sharepoint_action` para buscar sitios y gestionar elementos de unidad.",
  "settings.storage.sharepoint.openAzurePortal": "Abrir Azure Portal",
  "settings.storage.sharepoint.accessTokenPlaceholder": "Token de acceso de Microsoft Graph",
  "settings.storage.sharepoint.accessTokenHint":
    "Usa un token con permiso Sites.ReadWrite.All o Files.ReadWrite.All.",
  "settings.storage.sharepoint.siteIdLabel": "ID del sitio (opcional)",
  "settings.storage.sharepoint.siteIdPlaceholder": "ID del sitio de SharePoint",
  "settings.storage.sharepoint.driveIdLabel": "ID de unidad (opcional)",
  "settings.storage.sharepoint.driveIdPlaceholder": "ID de unidad predeterminada",
  "settings.storage.sharepoint.driveIdHint":
    "Define una unidad predeterminada para simplificar las llamadas a herramientas.",
  "settings.storage.panel.heading": "Almacenamiento",
  "settings.storage.panel.description":
    "Lo que CoWork guarda en este ordenador, en su carpeta de perfil. Los archivos propios de tus espacios de trabajo no se cuentan aquí.",
  "settings.storage.panel.counting": "Contando…",
  "settings.storage.panel.countAgain": "Volver a contar",
  "settings.storage.panel.showFolder": "Mostrar carpeta",
  "settings.storage.panel.usedFree": "usados · {free} libres en este disco",
  "settings.storage.panel.used": "usados",
  "settings.storage.panel.partialHint":
    "La carpeta tiene demasiados archivos para contarlos de una vez; estos tamaños son al menos esta cifra.",
  "settings.storage.panel.categoriesAria": "Almacenamiento por tipo",
  "settings.storage.panel.categoryBarAria": "{label}: {size}",
  "settings.storage.panel.chronicleHint":
    "{hint}. Bórralas en Ajustes > Herramientas integradas > Chronicle.",
  "settings.storage.panel.clearCache": "Borrar caché",
  "settings.storage.panel.clearCacheDone": "Se han borrado {freed} de caché.",
  "settings.storage.panel.clearCacheEmpty": "La caché estaba vacía.",
  "settings.storage.panel.backupsOne": "{count} copia",
  "settings.storage.panel.backupsMany": "{count} copias",
  "settings.storage.panel.backupsFolder": "copias · ",
  "settings.storage.panel.moveToTrash": "Mover a la papelera",
  "settings.storage.panel.moveToTrashAria": "Mover {name} a la papelera",
  "settings.storage.panel.moveAllToTrash": "Mover todas a la papelera",
  "settings.storage.panel.showBackupsFolder": "Mostrar carpeta de copias",
  "settings.storage.panel.trashConfirmOne":
    "¿Mover «{name}» ({size}) a la papelera?{onlyCopyNote} Puedes recuperarla de la papelera hasta que la vacíes.",
  "settings.storage.panel.trashConfirmMany":
    "¿Mover {count} copias ({size}) a la papelera?{onlyCopyNote} Puedes recuperarlas de la papelera hasta que la vacíes.",
  "settings.storage.panel.onlyCopyOne":
    " «{name}» es la única copia de memoria que CoWork retiró en una actualización.",
  "settings.storage.panel.onlyCopyMany":
    " {count} de ellas son la única copia de memoria que CoWork retiró en una actualización.",
  "settings.storage.panel.trashFailed": "No se han podido mover {count}: {names}",
  "settings.storage.panel.trashMovedOne": "Se ha movido 1 copia a la papelera.",
  "settings.storage.panel.trashMovedMany": "Se han movido {count} copias a la papelera.",
  "settings.storage.panel.category.database.label": "Base de datos",
  "settings.storage.panel.category.database.hint": "Sesiones, mensajes, ajustes e historial",
  "settings.storage.panel.category.database_copies.label": "Copias de seguridad",
  "settings.storage.panel.category.database_copies.hint":
    "Copias de la base de datos y de la memoria hechas antes de actualizaciones y limpiezas",
  "settings.storage.panel.category.browser_data.label": "Datos del navegador",
  "settings.storage.panel.category.browser_data.hint":
    "Inicios de sesión, cookies y datos de sitios del navegador integrado",
  "settings.storage.panel.category.cache.label": "Caché",
  "settings.storage.panel.category.cache.hint":
    "Páginas, scripts y gráficos guardados; se pueden borrar sin riesgo",
  "settings.storage.panel.category.undo_history.label": "Historial de deshacer",
  "settings.storage.panel.category.undo_history.hint":
    "Versiones anteriores de archivos, guardadas para poder deshacer turnos y ediciones",
  "settings.storage.panel.category.chronicle.label": "Chronicle",
  "settings.storage.panel.category.chronicle.hint": "Capturas de pantalla recientes",
  "settings.storage.panel.category.files.label": "Archivos creados por CoWork",
  "settings.storage.panel.category.files.hint":
    "Lienzos, grabaciones, adjuntos y carpetas de tareas programadas",
  "settings.storage.panel.category.skills_tools.label": "Skills y herramientas",
  "settings.storage.panel.category.skills_tools.hint":
    "Datos de skills, extensiones y servidores MCP",
  "settings.storage.panel.category.memory.label": "Memoria",
  "settings.storage.panel.category.memory.hint": "La carpeta de memoria",
  "settings.storage.panel.category.other.label": "Otros",
  "settings.storage.panel.category.other.hint": "Registros, archivos de ajustes y todo lo demás",
  "settings.storage.panel.cleanup.heading": "Sesiones antiguas",
  "settings.storage.panel.cleanup.description":
    "Mantén la barra lateral corta. Las sesiones fijadas y las que siguen trabajando nunca se archivan ni se eliminan. Las sesiones archivadas permanecen en la lista Archivadas de la barra lateral hasta que se eliminen.",
  "settings.storage.panel.cleanup.archiveLabel": "Archivar sesiones sin actividad",
  "settings.storage.panel.cleanup.deleteLabel": "Eliminar definitivamente las sesiones archivadas",
  "settings.storage.panel.cleanup.never": "Nunca",
  "settings.storage.panel.cleanup.afterDays": "Después de {days} días",
  "settings.storage.panel.cleanup.scheduleNote":
    "Esto se ejecuta una vez al día. La eliminación empieza esos días después de activarla y borra definitivamente la sesión, sus mensajes y sus archivos. Las conversaciones con bots y los chats secundarios se conservan.",
  "settings.storage.panel.cleanup.runNow": "Limpiar ahora…",
  "settings.storage.panel.cleanup.cleanUpGroupAria": "Limpiar ahora",
  "settings.storage.panel.cleanup.cleanUpAndDelete": "Limpiar y eliminar",
  "settings.storage.panel.cleanup.archiveThem": "Archivarlas",
  "settings.storage.panel.cleanup.cancel": "Cancelar",
  "settings.storage.panel.cleanup.readSettingsFailed":
    "No se han podido leer los ajustes de limpieza.",
  "settings.storage.panel.cleanup.saveSettingsFailed":
    "No se han podido guardar los ajustes de limpieza.",
  "settings.storage.panel.cleanup.cleanupFailed": "No se han podido limpiar las sesiones.",
  "settings.storage.panel.cleanup.nothingToClean": "No hay nada que limpiar ahora mismo.",
  "settings.storage.panel.cleanup.nothingNeeded": "No hacía falta limpiar nada.",
  "settings.storage.panel.cleanup.previewArchivesOne": "archiva {count} sesión",
  "settings.storage.panel.cleanup.previewArchivesMany": "archiva {count} sesiones",
  "settings.storage.panel.cleanup.previewDeletesOne":
    "elimina definitivamente {count} sesión archivada",
  "settings.storage.panel.cleanup.previewDeletesMany":
    "elimina definitivamente {count} sesiones archivadas",
  "settings.storage.panel.cleanup.resultArchivedOne": "se archivó {count} sesión",
  "settings.storage.panel.cleanup.resultArchivedMany": "se archivaron {count} sesiones",
  "settings.storage.panel.cleanup.resultDeletedOne":
    "se eliminó definitivamente {count} sesión archivada",
  "settings.storage.panel.cleanup.resultDeletedMany":
    "se eliminaron definitivamente {count} sesiones archivadas",
  "settings.storage.panel.partsJoin": " y ",
  "settings.storage.panel.preview": "Esto {text}.",
  "settings.storage.panel.done": "{text}.",
  "settings.storage.integration.notion.name": "Notion",
  "settings.storage.integration.notion.description":
    "Busca y crea contenido en tus páginas de Notion.",
  "settings.storage.integration.sharepoint.name": "SharePoint",
  "settings.storage.integration.sharepoint.description":
    "Obtén respuestas detalladas de tu contenido de SharePoint.",
  "settings.storage.integration.onedrive.name": "OneDrive",
  "settings.storage.integration.onedrive.description":
    "Obtén respuestas detalladas de tu contenido de OneDrive.",
  "settings.storage.integration.googleworkspace.name": "Gmail",
  "settings.storage.integration.googleworkspace.description":
    "Conecta Gmail para buscar en la bandeja de entrada, leer hilos, redactar borradores, enviar y gestionar etiquetas.",
  "settings.storage.integration.agentmail.name": "AgentMail",
  "settings.storage.integration.agentmail.description":
    "Bandejas de entrada nativas para agentes, pods, dominios, claves con ámbito y correo en tiempo real.",
  "settings.storage.integration.box.name": "Box",
  "settings.storage.integration.box.description":
    "Obtén respuestas detalladas de tu contenido de Box.",
  "settings.storage.integration.dropbox.name": "Dropbox",
  "settings.storage.integration.dropbox.description": "Busca y accede a tu contenido de Dropbox.",
  "settings.storage.integration.teams-meetings.name": "Transcripciones de reuniones de Teams",
  "settings.storage.integration.teams-meetings.description":
    "Guarda las transcripciones de las reuniones de Teams que organizas como notas locales.",
  "settings.storage.integration.meeting-recorder.name": "Grabadora de reuniones",
  "settings.storage.integration.meeting-recorder.description":
    "Graba una reunión en este ordenador, transcríbela y conviértela en notas.",
  "settings.storage.integration.pact.name": "Agentes empresariales PACT",
  "settings.storage.integration.pact.description":
    "Habla con el agente propio de una empresa en tu nombre, con un acceso a la cuenta que apruebas en su página de inicio de sesión.",
  "settings.extensions.common.enabled": "Activado",
  "settings.extensions.common.disabled": "Desactivado",
  "settings.extensions.common.blockedByPolicy": "Bloqueado por la política",
  "settings.extensions.common.requiredByPolicy": "Obligatorio por la política",
  "settings.extensions.common.quarantined": "En cuarentena",
  "settings.extensions.common.securityWarning": "Aviso de seguridad",
  "settings.extensions.common.quarantinedImports": "Importaciones en cuarentena",
  "settings.extensions.common.uninstall": "Desinstalar",
  "settings.extensions.common.uninstalling": "Desinstalando...",
  "settings.extensions.common.remove": "Quitar",
  "settings.extensions.common.cancel": "Cancelar",
  "settings.extensions.common.install": "Instalar",
  "settings.extensions.common.installing": "Instalando...",
  "settings.extensions.common.searching": "Buscando...",
  "settings.extensions.common.close": "Cerrar",
  "settings.extensions.common.refresh": "Actualizar",
  "settings.extensions.common.refreshing": "Actualizando...",
  "settings.extensions.common.openFolder": "Abrir carpeta",
  "settings.extensions.common.edit": "Editar",
  "settings.extensions.common.delete": "Eliminar",
  "settings.extensions.common.open": "Abrir",
  "settings.extensions.common.use": "Usar",
  "settings.extensions.common.skills": "Skills",
  "settings.extensions.common.viewReport": "Ver informe",
  "settings.extensions.common.hideReport": "Ocultar informe",
  "settings.extensions.common.retryScan": "Reintentar análisis",
  "settings.extensions.common.scanning": "Analizando...",
  "settings.extensions.addTools.action.openSetup": "Abrir configuración",
  "settings.extensions.addTools.action.viewPacks": "Ver paquetes",
  "settings.extensions.addTools.action.unavailableHere": "No disponible aquí",
  "settings.extensions.addTools.action.browseSkills": "Explorar skills",
  "settings.extensions.addTools.action.viewConnectors": "Ver conectores",
  "settings.extensions.addTools.action.desktopSetupRequired":
    "Requiere configuración de escritorio",
  "settings.extensions.addTools.availability.customizeToggle":
    "Consulta y activa aquí los paquetes y skills instalados. Instalar o importar paquetes requiere la aplicación de escritorio.",
  "settings.extensions.addTools.availability.customizeReadOnly":
    "Consulta aquí los paquetes instalados y explora el catálogo. Instalar o cambiar paquetes requiere la aplicación de escritorio.",
  "settings.extensions.addTools.availability.customizeUnavailable":
    "Los detalles de los paquetes de funciones no están disponibles en este host del navegador.",
  "settings.extensions.addTools.availability.skillsReadOnly":
    "Explora skills y comprueba sus requisitos aquí. Instala, importa o quita skills en la aplicación de escritorio.",
  "settings.extensions.addTools.availability.skillsUnavailable":
    "La exploración de skills no está disponible en este host del navegador.",
  "settings.extensions.addTools.availability.integrationsReadOnly":
    "La configuración de conectores y los cambios de cuenta están disponibles en la aplicación de escritorio.",
  "settings.extensions.addTools.availability.integrationsUnavailable":
    "La configuración de conectores e integraciones nativas no está disponible en este host del navegador.",
  "settings.extensions.addTools.availability.mcpUnavailable":
    "La gestión de servidores MCP no está disponible en este host del navegador.",
  "settings.extensions.addTools.availability.toolsUnavailable":
    "Los ajustes de herramientas integradas no están disponibles en este host del navegador.",
  "settings.extensions.addTools.availability.channelDesktop":
    "Los ajustes de canales y del sistema están disponibles en la aplicación de escritorio.",
  "settings.extensions.addTools.paths.featurePacks.name": "Paquetes de funciones y plugins",
  "settings.extensions.addTools.paths.featurePacks.description":
    "Conjuntos de skills, comandos y roles de agente.",
  "settings.extensions.addTools.paths.featurePacks.setup":
    "Revisa los permisos de los paquetes y los conectores recomendados en Paquetes de funciones.",
  "settings.extensions.addTools.paths.skillStore.name": "Skill Store",
  "settings.extensions.addTools.paths.skillStore.description":
    "Explora skills y revisa sus requisitos antes de usarlas.",
  "settings.extensions.addTools.paths.skillStore.setup":
    "Instala y resuelve los requisitos que falten en Skill Store.",
  "settings.extensions.addTools.paths.connectors.name": "Conectores e integraciones nativas",
  "settings.extensions.addTools.paths.connectors.description":
    "Conecta cuentas y servicios mediante sus propios flujos de configuración.",
  "settings.extensions.addTools.paths.connectors.setup":
    "Abre Conectores para las credenciales, la configuración de cuentas y los detalles de conexión.",
  "settings.extensions.addTools.paths.mcp.name": "Servidores MCP",
  "settings.extensions.addTools.paths.mcp.description":
    "Configura servidores y revisa su estado de conexión en directo.",
  "settings.extensions.addTools.paths.mcp.setup":
    "Abre Servidores MCP para instalar, configurar, conectar o reparar un servidor.",
  "settings.extensions.addTools.paths.builtinTools.name": "Herramientas integradas",
  "settings.extensions.addTools.paths.builtinTools.description":
    "Gestiona las herramientas incluidas con CoWork, incluido el uso del ordenador.",
  "settings.extensions.addTools.paths.builtinTools.setup":
    "Revisa los controles de herramientas y los requisitos locales en Herramientas integradas.",
  "settings.extensions.addTools.channels.slack.description":
    "Configura el acceso al espacio de trabajo de Slack y la entrega de mensajes.",
  "settings.extensions.addTools.channels.telegram.description":
    "Configura la conexión del bot de Telegram y la entrega de mensajes.",
  "settings.extensions.addTools.channels.whatsapp.description":
    "Configura la conexión del canal de WhatsApp y la entrega de mensajes.",
  "settings.extensions.addTools.channels.defaultDescription":
    "Configura los ajustes del canal {name} y la entrega de mensajes.",
  "settings.extensions.addTools.source.nativeIntegration": "Integración nativa",
  "settings.extensions.addTools.source.channelSettings": "Ajustes del canal",
  "settings.extensions.addTools.source.installedPack": "Paquete de funciones instalado",
  "settings.extensions.addTools.source.skillSource": "skill de {source}",
  "settings.extensions.addTools.source.local": "Local",
  "settings.extensions.addTools.source.configuredMcp": "Servidor MCP configurado",
  "settings.extensions.addTools.source.packRegistry": "Registro de paquetes de funciones",
  "settings.extensions.addTools.source.mcpRegistry": "Registro de MCP",
  "settings.extensions.addTools.source.skillStore": "Skill Store",
  "settings.extensions.addTools.state.accountReadinessUnknown":
    "Cuenta y disponibilidad desconocidas",
  "settings.extensions.addTools.state.channelReadinessUnknown":
    "Configuración y preparación de la entrega de mensajes desconocidas",
  "settings.extensions.addTools.state.blockedByPolicy": "Bloqueado por la política",
  "settings.extensions.addTools.state.errorWorkflowUnknown":
    "Error; preparación del flujo de trabajo desconocida",
  "settings.extensions.addTools.state.enabledWorkflowUnknown":
    "Activado; preparación del flujo de trabajo desconocida",
  "settings.extensions.addTools.state.disabled": "Desactivado",
  "settings.extensions.addTools.state.missingRequirements": "Faltan requisitos",
  "settings.extensions.addTools.state.requirementsMet":
    "Requisitos cumplidos; éxito de la tarea desconocido",
  "settings.extensions.addTools.state.readinessUnknown": "Disponibilidad desconocida",
  "settings.extensions.addTools.state.mcpStatusWorkflowUnknown":
    "{status}; preparación del flujo de trabajo desconocida",
  "settings.extensions.addTools.state.connectionStatusUnknown": "Estado de conexión desconocido",
  "settings.extensions.addTools.state.setupReadinessUnknown":
    "Configuración y disponibilidad desconocidas",
  "settings.extensions.addTools.state.requirementsReadinessUnknown":
    "Requisitos y disponibilidad desconocidos",
  "settings.extensions.addTools.state.connectionReadinessUnknown":
    "Conexión y disponibilidad desconocidas",
  "settings.extensions.addTools.detail.recommendedConnectors": "Conectores recomendados: {names}",
  "settings.extensions.addTools.detail.serverDisabled": "El servidor está desactivado",
  "settings.extensions.addTools.detail.listedSkills": "{count} skills listadas",
  "settings.extensions.addTools.detail.installMethod": "Método de instalación: {method}",
  "settings.extensions.addTools.fallback.featurePack": "Paquete de funciones",
  "settings.extensions.addTools.fallback.skill": "Skill",
  "settings.extensions.addTools.fallback.configuredMcp": "Servidor MCP configurado",
  "settings.extensions.addTools.fallback.mcpServer": "Servidor MCP",
  "settings.extensions.addTools.missingRequirements": "Falta: {items}",
  "settings.extensions.addTools.error.packStatusUnavailable":
    "El estado de los paquetes de funciones no está disponible",
  "settings.extensions.addTools.error.skillStatusUnavailable":
    "El estado de las skills no está disponible",
  "settings.extensions.addTools.error.mcpStatusUnavailable":
    "El estado de conexión de MCP no está disponible",
  "settings.extensions.addTools.error.packRegistryUnavailable":
    "El registro de paquetes de funciones no está disponible",
  "settings.extensions.addTools.error.skillStoreUnavailable":
    "La búsqueda de Skill Store no está disponible",
  "settings.extensions.addTools.error.clawHubUnavailable":
    "La búsqueda de ClawHub no está disponible",
  "settings.extensions.addTools.error.mcpRegistryUnavailable":
    "El registro de MCP no está disponible",
  "settings.extensions.addTools.noticesSuffix":
    "{notices}. Abre la pantalla de configuración correspondiente o actualiza para comprobar de nuevo.",
  "settings.extensions.addTools.header.title": "Añadir herramientas",
  "settings.extensions.addTools.header.subtitle":
    "Descubre qué puede usar CoWork y completa la configuración en el lugar adecuado.",
  "settings.extensions.addTools.header.refresh": "Actualizar",
  "settings.extensions.addTools.header.refreshAria": "Actualizar el estado de las herramientas",
  "settings.extensions.addTools.search.placeholder":
    "Busca paquetes, skills, conectores, canales y servidores MCP",
  "settings.extensions.addTools.search.aria": "Buscar herramientas",
  "settings.extensions.addTools.results.searchResults": "Resultados de búsqueda",
  "settings.extensions.addTools.results.toolsToExplore": "Herramientas para explorar",
  "settings.extensions.addTools.results.hint":
    "Las etiquetas reflejan el estado del catálogo o de la configuración. No confirman que una acción vaya a funcionar.",
  "settings.extensions.addTools.results.loading": "Cargando…",
  "settings.extensions.addTools.results.empty":
    "No se devolvieron resultados. Puede que un catálogo no tenga coincidencias o que su búsqueda no esté disponible; abre el catálogo completo para comprobarlo.",
  "settings.extensions.addTools.results.showingMatches":
    "Se muestran 30 de {count} coincidencias. Refina la búsqueda o abre el catálogo correspondiente arriba.",
  "settings.extensions.addTools.permissions.browserHost":
    "Los permisos y las aprobaciones de herramientas se gestionan por separado. Los ajustes de Sistema y seguridad están disponibles en la aplicación de escritorio.",
  "settings.extensions.addTools.permissions.desktop":
    "Los permisos y las aprobaciones de herramientas se gestionan de forma independiente de la instalación.",
  "settings.extensions.addTools.permissions.review": "Revisar Sistema y seguridad",
  "settings.extensions.addTools.permissions.reviewUnavailableTitle":
    "Los ajustes de Sistema y seguridad están disponibles en la aplicación de escritorio",
  "settings.extensions.packs.error.load": "No se pudieron cargar los paquetes de plugins",
  "settings.extensions.packs.error.updatePack": "No se pudo actualizar el paquete de plugins",
  "settings.extensions.packs.error.updateSkill": "No se pudo actualizar la skill del paquete",
  "settings.extensions.packs.error.uninstallPack": "No se pudo desinstalar {name}.",
  "settings.extensions.packs.sidebar.title": "Paquetes de funciones",
  "settings.extensions.packs.sidebar.browseStore": "Explorar la tienda de plugins",
  "settings.extensions.packs.sidebar.note":
    "Activa flujos de trabajo integrados como Legal, SMB, finanzas y otros paquetes de dominio.",
  "settings.extensions.packs.sidebar.browserHostToggle":
    "Este host del navegador puede mostrar los detalles de los paquetes instalados y alternar los estados de paquetes y skills. Instalar, importar y crear paquetes requiere la aplicación de escritorio.",
  "settings.extensions.packs.sidebar.browserHostReadOnly":
    "Este host del navegador puede mostrar los detalles de los paquetes instalados. Los cambios de paquetes y skills, instalar, importar y crear paquetes requieren la aplicación de escritorio.",
  "settings.extensions.packs.sidebar.searchPlaceholder": "Buscar paquetes y skills...",
  "settings.extensions.packs.sidebar.connectors": "Conectores",
  "settings.extensions.packs.sidebar.connectorsDesktopOnly":
    "La configuración de conectores está disponible en la aplicación de escritorio.",
  "settings.extensions.packs.sidebar.personalPlugins": "Plugins personales",
  "settings.extensions.packs.sidebar.organizationPlugins": "Plugins de la organización",
  "settings.extensions.packs.sidebar.builtInPacks": "Paquetes integrados",
  "settings.extensions.packs.sidebar.updateAvailable": "Actualización disponible",
  "settings.extensions.packs.detail.loading": "Cargando paquetes de plugins...",
  "settings.extensions.packs.detail.selectPack":
    "Selecciona un paquete de plugins en la barra lateral",
  "settings.extensions.packs.detail.quarantinedCannotEnable":
    "No se puede activar un paquete en cuarentena",
  "settings.extensions.packs.detail.changeStateDesktop":
    "Cambia el estado del paquete en la aplicación de escritorio",
  "settings.extensions.packs.detail.updateAvailableVersion": "Actualización disponible: v{version}",
  "settings.extensions.packs.detail.bestFor": "Ideal para:",
  "settings.extensions.packs.detail.outcomeExamples": "Ejemplos de resultados:",
  "settings.extensions.packs.detail.recommendedConnectors": "Conectores recomendados:",
  "settings.extensions.packs.detail.viewConnectorAvailability":
    "Ver disponibilidad del conector {name}",
  "settings.extensions.packs.detail.setUpConnector": "Configurar {name}",
  "settings.extensions.packs.detail.quarantinedSkillCannotEnable":
    "No se puede activar una skill de un paquete en cuarentena",
  "settings.extensions.packs.detail.changeSkillStateDesktop":
    "Cambia el estado de la skill del paquete en la aplicación de escritorio",
  "settings.extensions.packs.detail.tryAsking": "Prueba a preguntar",
  "settings.extensions.packs.workflow.supportOps": "Operaciones de soporte",
  "settings.extensions.packs.workflow.itOps": "Operaciones de TI",
  "settings.extensions.packs.workflow.salesOps": "Operaciones de ventas",
  "settings.extensions.packs.tabs.commands": "Comandos",
  "settings.extensions.packs.tabs.skills": "Skills",
  "settings.extensions.packs.tabs.agents": "Agentes",
  "settings.extensions.packs.tabs.commandsHint":
    "Usa estos atajos para iniciar un flujo de trabajo por su nombre. Busca en tu lista de comandos en cualquier momento escribiendo / en la ventana de chat.",
  "settings.extensions.packs.tabs.noCommands": "Este paquete no tiene comandos",
  "settings.extensions.packs.tabs.noSkills": "Este paquete no tiene skills",
  "settings.extensions.packs.tabs.noAgents": "Este paquete no tiene agentes",
  "settings.extensions.packs.quarantine.retryDesktop":
    "Reintenta este análisis de seguridad en la aplicación de escritorio",
  "settings.extensions.packs.quarantine.removeDesktop":
    "Quita este paquete en cuarentena en la aplicación de escritorio",
  "settings.extensions.packs.uninstallDialog.title": "¿Desinstalar {name}?",
  "settings.extensions.packs.uninstallDialog.message":
    "Esto quita el paquete y sus skills, comandos y agentes de este ordenador.",
  "settings.extensions.pluginStore.title": "Tienda de plugins",
  "settings.extensions.pluginStore.actions.createPack": "+ Crear paquete",
  "settings.extensions.pluginStore.actions.createPackDesktop":
    "Crea paquetes en la aplicación de escritorio",
  "settings.extensions.pluginStore.actions.installFromUrl": "Instalar desde URL",
  "settings.extensions.pluginStore.actions.importPacksDesktop":
    "Importa paquetes en la aplicación de escritorio",
  "settings.extensions.pluginStore.browserHint":
    "Explora aquí el catálogo de paquetes. Instalar, importar o crear paquetes está disponible en la aplicación de escritorio.",
  "settings.extensions.pluginStore.installUrl.heading": "Instalar desde URL o repositorio de Git",
  "settings.extensions.pluginStore.installUrl.hint":
    "Pega una URL de GitHub (p. ej., github:owner/repo) o un enlace directo a un cowork.plugin.json",
  "settings.extensions.pluginStore.installUrl.placeholder": "github:owner/repo o https://...",
  "settings.extensions.pluginStore.scaffold.heading": "Crear un nuevo paquete de plugins",
  "settings.extensions.pluginStore.scaffold.hint":
    "Crea un esqueleto de paquete nuevo en tu directorio de extensiones (~/.cowork/extensions/)",
  "settings.extensions.pluginStore.scaffold.namePlaceholder":
    "mi-paquete-personalizado (kebab-case)",
  "settings.extensions.pluginStore.scaffold.displayNamePlaceholder":
    "Mi paquete personalizado (nombre visible)",
  "settings.extensions.pluginStore.scaffold.categories.custom": "Personalizado",
  "settings.extensions.pluginStore.scaffold.categories.engineering": "Ingeniería",
  "settings.extensions.pluginStore.scaffold.categories.sales": "Ventas",
  "settings.extensions.pluginStore.scaffold.categories.finance": "Finanzas",
  "settings.extensions.pluginStore.scaffold.categories.hr": "RR. HH.",
  "settings.extensions.pluginStore.scaffold.categories.design": "Diseño",
  "settings.extensions.pluginStore.scaffold.categories.data": "Datos",
  "settings.extensions.pluginStore.scaffold.categories.marketing": "Marketing",
  "settings.extensions.pluginStore.scaffold.categories.operations": "Operaciones",
  "settings.extensions.pluginStore.scaffold.categories.security": "Seguridad",
  "settings.extensions.pluginStore.scaffold.categories.productivity": "Productividad",
  "settings.extensions.pluginStore.scaffold.categories.management": "Gestión",
  "settings.extensions.pluginStore.scaffold.categories.product": "Producto",
  "settings.extensions.pluginStore.actions.create": "Crear",
  "settings.extensions.pluginStore.actions.creating": "Creando...",
  "settings.extensions.pluginStore.search.placeholder": "Buscar paquetes de plugins...",
  "settings.extensions.pluginStore.search.all": "Todos",
  "settings.extensions.pluginStore.empty.noMatch":
    "No se encontraron paquetes que coincidan con tu búsqueda",
  "settings.extensions.pluginStore.empty.none": "No hay paquetes disponibles en el registro",
  "settings.extensions.pluginStore.card.byAuthor": "de {author}",
  "settings.extensions.pluginStore.card.skillCount.one": "{count} skill",
  "settings.extensions.pluginStore.card.skillCount.many": "{count} skills",
  "settings.extensions.pluginStore.card.agentCount.one": "{count} agente",
  "settings.extensions.pluginStore.card.agentCount.many": "{count} agentes",
  "settings.extensions.pluginStore.card.installDesktop":
    "Instala este paquete en la aplicación de escritorio",
  "settings.extensions.pluginStore.pagination.previous": "Anterior",
  "settings.extensions.pluginStore.pagination.next": "Siguiente",
  "settings.extensions.pluginStore.pagination.pageOf": "Página {page} de {pageCount}",
  "settings.extensions.pluginStore.error.noInstaller":
    "No hay un instalador compatible disponible para este paquete.",
  "settings.extensions.pluginStore.error.installBrowserHost":
    "La instalación de paquetes no está disponible en este host del navegador. Instala paquetes en la aplicación de escritorio.",
  "settings.extensions.pluginStore.error.noDownloadUrl":
    "No hay URL de descarga disponible para este paquete",
  "settings.extensions.pluginStore.error.installFailed": "Error en la instalación",
  "settings.extensions.pluginStore.error.importUrlDesktop":
    "Importar paquetes desde una URL está disponible en la aplicación de escritorio.",
  "settings.extensions.pluginStore.error.createDesktop":
    "Crear paquetes está disponible en la aplicación de escritorio.",
  "settings.extensions.pluginStore.error.scaffoldFailed": "Error al crear el esqueleto",
  "settings.extensions.pluginStore.result.installedNamed": "Instalado {name}",
  "settings.extensions.pluginStore.result.createdAt": "Paquete creado en {path}",
  "settings.extensions.pluginStore.fallback.pack": "paquete",
  "settings.extensions.pluginStore.author.unknown": "Desconocido",
  "settings.extensions.skills.loading": "Cargando skills...",
  "settings.extensions.skills.error.load": "No se pudieron cargar las skills",
  "settings.extensions.skills.error.reload": "No se pudieron recargar las skills",
  "settings.extensions.skills.error.addDirectory":
    "No se pudo añadir el directorio de skills externo",
  "settings.extensions.skills.error.removeDirectory":
    "No se pudo quitar el directorio de skills externo",
  "settings.extensions.skills.error.openDirectory":
    "No se pudo abrir el directorio de skills externo",
  "settings.extensions.skills.confirmDelete": "¿Seguro que quieres eliminar esta skill?",
  "settings.extensions.skills.error.delete": "No se pudo eliminar la skill",
  "settings.extensions.skills.error.save": "No se pudo guardar la skill",
  "settings.extensions.skills.uncategorized": "Sin categoría",
  "settings.extensions.skills.actions.reload": "Recargar",
  "settings.extensions.skills.actions.newSkill": "Nueva skill",
  "settings.extensions.skills.description":
    "Crea plantillas de prompt personalizadas para lo que hacemos a menudo. Las skills se guardan como archivos JSON y se pueden compartir o controlar con versiones.",
  "settings.extensions.skills.externalDirectories.label": "Directorios de skills externos",
  "settings.extensions.skills.externalDirectories.placeholder": "/absolute/path/to/shared/skills",
  "settings.extensions.skills.externalDirectories.add": "Añadir directorio",
  "settings.extensions.skills.externalDirectories.hint":
    "Los directorios externos se cargan en modo de solo lectura. Las instalaciones gestionadas siguen yendo a la carpeta principal de skills de CoWork y tienen prioridad sobre estas rutas compartidas.",
  "settings.extensions.skills.empty.title": "No se encontraron skills personalizadas.",
  "settings.extensions.skills.empty.hint":
    "Haz clic en «Nueva skill» para crear tu primera skill o en «Abrir carpeta» para añadir archivos JSON de skills manualmente.",
  "settings.extensions.skills.badges.bundled": "Incluida",
  "settings.extensions.skills.badges.managed": "Gestionada",
  "settings.extensions.skills.badges.external": "Externa",
  "settings.extensions.skills.badges.workspace": "Espacio de trabajo",
  "settings.extensions.skills.badges.behavior": "Comportamiento",
  "settings.extensions.skills.editor.createTitle": "Crear nueva skill",
  "settings.extensions.skills.editor.editTitle": "Editar skill",
  "settings.extensions.skills.editor.icon": "Icono",
  "settings.extensions.skills.editor.nameRequired": "Nombre *",
  "settings.extensions.skills.editor.namePlaceholder": "Mi skill personalizada",
  "settings.extensions.skills.editor.category": "Categoría",
  "settings.extensions.skills.editor.categoryPlaceholder": "Desarrollo, documentación, etc.",
  "settings.extensions.skills.editor.descriptionRequired": "Descripción *",
  "settings.extensions.skills.editor.descriptionPlaceholder": "¿Qué hace esta skill?",
  "settings.extensions.skills.editor.promptRequired": "Plantilla de prompt *",
  "settings.extensions.skills.editor.promptPlaceholderBefore":
    "Introduce la plantilla del prompt. Usa",
  "settings.extensions.skills.editor.promptPlaceholderAfter": "para los marcadores.",
  "settings.extensions.skills.editor.promptHintBefore": "Usa",
  "settings.extensions.skills.editor.promptHintAfter":
    "para insertar valores de parámetros en el prompt.",
  "settings.extensions.skills.editor.parametersHeading": "Parámetros",
  "settings.extensions.skills.editor.addParameter": "+ Añadir parámetro",
  "settings.extensions.skills.editor.noParameters":
    "No se han definido parámetros. Añade parámetros para que tu skill sea configurable.",
  "settings.extensions.skills.editor.paramName": "Nombre",
  "settings.extensions.skills.editor.paramNamePlaceholder": "paramName",
  "settings.extensions.skills.editor.paramType": "Tipo",
  "settings.extensions.skills.editor.paramTypeString": "Texto",
  "settings.extensions.skills.editor.paramTypeNumber": "Número",
  "settings.extensions.skills.editor.paramTypeBoolean": "Booleano",
  "settings.extensions.skills.editor.paramTypeSelect": "Selección",
  "settings.extensions.skills.editor.paramRequired": "Obligatorio",
  "settings.extensions.skills.editor.paramDescription": "Descripción",
  "settings.extensions.skills.editor.paramDescriptionPlaceholder":
    "¿Para qué sirve este parámetro?",
  "settings.extensions.skills.editor.paramDefault": "Valor predeterminado",
  "settings.extensions.skills.editor.paramDefaultPlaceholder": "Valor predeterminado",
  "settings.extensions.skills.editor.paramOptions": "Opciones (separadas por comas)",
  "settings.extensions.skills.editor.paramOptionsPlaceholder": "opción1, opción2, opción3",
  "settings.extensions.skills.editor.createAction": "Crear skill",
  "settings.extensions.skills.editor.saveAction": "Guardar cambios",
  "settings.extensions.skillHub.header.description":
    "Gestiona skills seleccionadas, explora ClawHub e importa paquetes de skills de terceros.",
  "settings.extensions.skillHub.header.browserNotice":
    "Explora skills y comprueba su estado aquí. Instala, importa, quita o vuelve a analizar skills en la aplicación de escritorio.",
  "settings.extensions.skillHub.error.loadStatus": "No se pudo cargar el estado de las skills",
  "settings.extensions.skillHub.error.searchFailed": "Error en la búsqueda",
  "settings.extensions.skillHub.error.installFailed": "Error en la instalación",
  "settings.extensions.skillHub.error.importFailed": "Error en la importación",
  "settings.extensions.skillHub.error.importSkillsDesktop":
    "Importa skills en la aplicación de escritorio.",
  "settings.extensions.skillHub.error.pasteSourceFirst":
    "Pega primero un repositorio de Git, una URL de ClawHub o una URL directa de skill",
  "settings.extensions.skillHub.error.uninstallFailed": "Error al desinstalar",
  "settings.extensions.skillHub.error.retryScanFailed": "Error al reintentar el análisis",
  "settings.extensions.skillHub.error.removeQuarantined":
    "No se pudo quitar la importación en cuarentena",
  "settings.extensions.skillHub.confirmUninstall": "¿Seguro que quieres desinstalar «{skillId}»?",
  "settings.extensions.skillHub.outcome.installedWithWarning": "Instalada con aviso de seguridad",
  "settings.extensions.skillHub.outcome.importQuarantined": "Importación en cuarentena",
  "settings.extensions.skillHub.badge.ready": "Lista",
  "settings.extensions.skillHub.badge.blocked": "Bloqueada",
  "settings.extensions.skillHub.badge.missingRequirements": "Faltan requisitos",
  "settings.extensions.skillHub.badge.overridesBuiltIn": "Sustituye a la integrada",
  "settings.extensions.skillHub.badge.overridesBuiltInTitle":
    "Esta skill instalada sustituye a la skill integrada con el mismo ID.",
  "settings.extensions.skillHub.badge.installed": "Instalada",
  "settings.extensions.skillHub.stats.downloads": "{count} descargas",
  "settings.extensions.skillHub.stats.currentInstalls": "{count} instalaciones actuales",
  "settings.extensions.skillHub.stats.allTimeInstalls": "{count} instalaciones totales",
  "settings.extensions.skillHub.actions.installSkillsDesktop":
    "Instala skills en la aplicación de escritorio",
  "settings.extensions.skillHub.actions.importSkillsDesktop":
    "Importa skills en la aplicación de escritorio",
  "settings.extensions.skillHub.actions.import": "Importar",
  "settings.extensions.skillHub.actions.search": "Buscar",
  "settings.extensions.skillHub.actions.dismiss": "Descartar",
  "settings.extensions.skillHub.externalImport.heading": "Importar skill externa",
  "settings.extensions.skillHub.externalImport.descriptionBefore":
    "Pega un repositorio de Git, la URL de una página de skill de ClawHub, una URL de JSON de skill directa o una URL directa de",
  "settings.extensions.skillHub.externalImport.descriptionAfter":
    "para traer skills de terceros a CoWork OS.",
  "settings.extensions.skillHub.externalImport.placeholder":
    "https://clawhub.ai/owner/skill o https://github.com/org/skill-repo",
  "settings.extensions.skillHub.browse.placeholder": "Buscar en el registro de CoWork...",
  "settings.extensions.skillHub.browse.aria": "Buscar en el registro de CoWork",
  "settings.extensions.skillHub.browse.empty":
    "No se devolvieron resultados. Puede que el registro no tenga coincidencias o que su búsqueda no esté disponible; prueba con otro término o actualiza.",
  "settings.extensions.skillHub.browse.searching": "Buscando en el registro...",
  "settings.extensions.skillHub.browse.hint":
    "Busca en el registro de CoWork para descubrir e instalar skills seleccionadas.",
  "settings.extensions.skillHub.clawHub.heading": "Explorar ClawHub",
  "settings.extensions.skillHub.clawHub.description":
    "Busca skills de ClawHub en vivo e instálalas directamente.",
  "settings.extensions.skillHub.clawHub.placeholder": "Buscar skills de ClawHub...",
  "settings.extensions.skillHub.clawHub.aria": "Buscar skills de ClawHub",
  "settings.extensions.skillHub.clawHub.topDownloads": "Más descargadas",
  "settings.extensions.skillHub.clawHub.topDownloadsDescription":
    "Las 10 skills públicas de ClawHub más descargadas ahora mismo.",
  "settings.extensions.skillHub.clawHub.empty":
    "No se devolvieron resultados. Puede que ClawHub no tenga coincidencias o que su búsqueda no esté disponible; prueba con el slug exacto o pega arriba la URL de una página de ClawHub.",
  "settings.extensions.skillHub.clawHub.searching": "Buscando en ClawHub...",
  "settings.extensions.skillHub.clawHub.loadingPopular": "Cargando skills populares de ClawHub...",
  "settings.extensions.skillHub.clawHub.hint":
    "Busca en ClawHub por nombre o slug, o pega arriba la URL de una página de ClawHub.",
  "settings.extensions.skillHub.installed.heading": "Skills instaladas",
  "settings.extensions.skillHub.installed.openFolderDesktop":
    "Abre la carpeta de skills en la aplicación de escritorio",
  "settings.extensions.skillHub.installed.quarantineDescription":
    "Estas importaciones de skills se guardaron de forma segura y se bloquearon para que no se activaran.",
  "settings.extensions.skillHub.installed.retryDesktop":
    "Reintenta los análisis de skills en la aplicación de escritorio",
  "settings.extensions.skillHub.installed.removeQuarantinedDesktop":
    "Quita las importaciones en cuarentena en la aplicación de escritorio",
  "settings.extensions.skillHub.installed.noFindings": "No hay hallazgos detallados disponibles.",
  "settings.extensions.skillHub.installed.uninstallDesktop":
    "Quita skills en la aplicación de escritorio",
  "settings.extensions.skillHub.installed.missingBinaries": "Faltan binarios: {items}",
  "settings.extensions.skillHub.installed.missingEnv": "Faltan variables de entorno: {items}",
  "settings.extensions.skillHub.installed.emptyTitle": "Aún no hay skills gestionadas instaladas.",
  "settings.extensions.skillHub.installed.emptyHint":
    "Explora el registro o ClawHub, o importa un paquete para añadir una.",
  "settings.extensions.skillHub.status.loading": "Cargando el estado de las skills...",
  "settings.extensions.skillHub.status.totalSkills": "Total de skills",
  "settings.extensions.skillHub.status.ready": "Listas",
  "settings.extensions.skillHub.status.missingDeps": "Faltan dependencias",
  "settings.extensions.skillHub.status.staleCopy.one":
    "1 copia guardada de una skill integrada coincide con una versión integrada anterior, por lo que se usa en su lugar la skill integrada actual: {names}. Los archivos antiguos permanecen en la carpeta de skills y se pueden eliminar allí.",
  "settings.extensions.skillHub.status.staleCopy.many":
    "{count} copias guardadas de skills integradas coinciden con una versión integrada anterior, por lo que se usan en su lugar las skills integradas actuales: {names}. Los archivos antiguos permanecen en la carpeta de skills y se pueden eliminar allí.",
  "settings.extensions.skillHub.status.group.bundled": "Skills incluidas",
  "settings.extensions.skillHub.status.group.managed": "Skills gestionadas",
  "settings.extensions.skillHub.status.group.workspace": "Skills del espacio de trabajo",
  "settings.extensions.skillHub.tabs.installed": "Instaladas",
  "settings.extensions.skillHub.tabs.registry": "Registro de CoWork",
  "settings.extensions.skillHub.tabs.status": "Estado",
  "settings.connectors.worktree.heading": "Aislamiento de worktrees de Git",
  "settings.connectors.worktree.description":
    "Cuando está activado, cada tarea obtiene su propia rama de Git aislada y su propio directorio de trabajo (worktree). Varios agentes pueden trabajar en el mismo repositorio simultáneamente sin conflictos.",
  "settings.connectors.worktree.enableLabel": "Activar el aislamiento de worktrees",
  "settings.connectors.worktree.enableDescription":
    "Cada nueva tarea en un repositorio de Git obtendrá automáticamente su propia rama y su propio worktree.",
  "settings.connectors.worktree.autoCommitLabel": "Confirmación automática al completar",
  "settings.connectors.worktree.autoCommitDescription":
    "Confirma automáticamente todos los cambios cuando una tarea se completa correctamente.",
  "settings.connectors.worktree.autoCleanupLabel": "Limpieza automática después de la fusión",
  "settings.connectors.worktree.autoCleanupDescription":
    "Elimina el directorio del worktree y la rama después de una fusión correcta.",
  "settings.connectors.worktree.branchPrefixLabel": "Prefijo de rama",
  "settings.connectors.worktree.branchPrefixDescription":
    'Prefijo para los nombres de rama generados automáticamente (p. ej., "cowork/" crea ramas como "cowork/fix-login-abc123").',
  "settings.connectors.worktree.commitPrefixLabel": "Prefijo del mensaje de confirmación",
  "settings.connectors.worktree.commitPrefixDescription":
    "Prefijo para los mensajes de confirmación generados automáticamente.",
  "settings.connectors.worktree.saved": "Ajustes guardados",
  "settings.connectors.worktree.saveError": "No se pudieron guardar los ajustes",
  "settings.connectors.worktree.recipeHeading": "Configuración para nuevos worktrees",
  "settings.connectors.worktree.recipeDescription":
    "Para cada espacio de trabajo: archivos que se copian de la copia principal a cada nuevo worktree de tarea, como {files}, y un comando que el agente ejecuta allí primero, como {command}. El comando pasa por las aprobaciones y el sandbox habituales del agente.",
  "settings.connectors.worktree.recipeFilesLabel":
    "Archivos que se copian (uno por línea, relativos al repositorio)",
  "settings.connectors.worktree.recipeCommandLabel": "Comando de configuración",
  "settings.connectors.identity.heading": "Resolución de identidad",
  "settings.connectors.identity.description":
    "Revisa las coincidencias entre buzones y canales, busca identificadores explícitos y consulta la cobertura de Slack, Teams, WhatsApp, Signal, iMessage y registros vinculados al CRM.",
  "settings.connectors.identity.loading": "Cargando la cobertura de identidades…",
  "settings.connectors.identity.manualHeading": "Búsqueda y enlace manual",
  "settings.connectors.identity.manualDescription":
    "Busca un usuario de canal, un número de Signal, un identificador de iMessage o un registro del CRM y vincúlalo explícitamente a la identidad elegida.",
  "settings.connectors.identity.searchPlaceholder":
    "Busca por nombre, correo, identificador, teléfono o ID del CRM",
  "settings.connectors.identity.chooseIdentity": "Elige la identidad de destino",
  "settings.connectors.identity.searching": "Buscando...",
  "settings.connectors.identity.search": "Buscar",
  "settings.connectors.identity.handleEmail": "Correo electrónico",
  "settings.connectors.identity.handleSlack": "Usuario de Slack",
  "settings.connectors.identity.handleTeams": "Usuario de Teams",
  "settings.connectors.identity.handleWhatsApp": "Teléfono de WhatsApp",
  "settings.connectors.identity.handleSignal": "Teléfono de Signal",
  "settings.connectors.identity.handleIMessage": "Identificador de iMessage",
  "settings.connectors.identity.handleCRM": "ID de contacto del CRM",
  "settings.connectors.identity.handleValuePlaceholder": "Identificador o valor del registro",
  "settings.connectors.identity.displayLabelPlaceholder": "Etiqueta visible",
  "settings.connectors.identity.copySearch": "Copiar la búsqueda al enlace manual",
  "settings.connectors.identity.clearSearch": "Borrar búsqueda",
  "settings.connectors.identity.linkManual": "Vincular identificador manual",
  "settings.connectors.identity.matchPercent": "{percent}% de coincidencia",
  "settings.connectors.identity.linkedTo": "vinculado a {name}",
  "settings.connectors.identity.fillForm": "Completar el formulario",
  "settings.connectors.identity.linking": "Vinculando...",
  "settings.connectors.identity.link": "Vincular",
  "settings.connectors.identity.unknownIdentity": "Identidad desconocida",
  "settings.connectors.identity.confidence": "{percent}% de confianza",
  "settings.connectors.identity.linked": "Vinculado:",
  "settings.connectors.identity.sectionSuggested": "Enlaces sugeridos",
  "settings.connectors.identity.sectionConfirmed": "Confirmados manualmente",
  "settings.connectors.identity.sectionRejected": "Rechazados",
  "settings.connectors.identity.sectionAutoLinked": "Vinculados automáticamente",
  "settings.connectors.identity.emptySuggested":
    "No hay coincidencias ambiguas que necesiten revisión.",
  "settings.connectors.identity.emptyConfirmed": "Aún no hay enlaces confirmados manualmente.",
  "settings.connectors.identity.emptyRejected": "No hay enlaces rechazados.",
  "settings.connectors.identity.emptyAutoLinked": "Aún no hay enlaces exactos de alta confianza.",
  "settings.connectors.identity.statResolvedMailbox": "Contactos de buzón resueltos",
  "settings.connectors.identity.statSuggested": "Enlaces sugeridos",
  "settings.connectors.identity.statConfirmed": "Enlaces confirmados",
  "settings.connectors.identity.statRejected": "Enlaces rechazados",
  "settings.connectors.identity.statUnresolvedSlack": "Usuarios de Slack sin resolver",
  "settings.connectors.identity.statUnresolvedTeams": "Usuarios de Teams sin resolver",
  "settings.connectors.identity.statUnresolvedWhatsApp": "Usuarios de WhatsApp sin resolver",
  "settings.connectors.identity.statUnresolvedSignal": "Usuarios de Signal sin resolver",
  "settings.connectors.identity.statUnresolvedIMessage": "Usuarios de iMessage sin resolver",
  "settings.connectors.identity.statResolvedCRM": "Contactos del CRM resueltos",
  "settings.connectors.identity.confirm": "Confirmar",
  "settings.connectors.identity.reject": "Rechazar",
  "settings.connectors.identity.unlink": "Desvincular",
} as const;
