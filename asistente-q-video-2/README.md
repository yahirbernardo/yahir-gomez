# ASISTENTE Q VIDEO 2.0

Backend Node.js para desplegar en Render.

## Qué hace esta primera versión

- `GET /health`: comprueba que el servidor está activo.
- `GET /`: muestra información del servicio.
- `POST /analyze`: reconoce enlaces públicos de YouTube/TikTok, intenta obtener metadatos mediante oEmbed y analiza una transcripción que envíe el usuario usando OpenAI Responses API.

**Limitación importante:** oEmbed solo proporciona metadatos/incrustación; no descarga automáticamente el audio ni los subtítulos. Para analizar el contenido real del vídeo, envía `transcriptText` o integra una fuente de audio/transcripción para la que tengas autorización.

## Desplegar en Render

- Runtime: Node
- Build Command: `npm install`
- Start Command: `npm start`
- Node: 20 o superior
- Environment Variables:
  - `OPENAI_API_KEY`: clave de API de OpenAI (secreto; nunca la publiques en GitHub).
  - `OPENAI_MODEL`: opcional; por defecto `gpt-4.1-mini`.
  - `API_SECRET`: opcional; si se configura, protege `POST /analyze` con Bearer token.
  - `ALLOWED_ORIGIN`: opcional; por defecto `*`.

No añadas un archivo `.env` al repositorio. Configura los secretos en Render.

## Probar

Estado:
```bash
curl https://TU-SERVICIO.onrender.com/health
```

Analizar una transcripción:
```bash
curl -X POST https://TU-SERVICIO.onrender.com/analyze \
  -H "Content-Type: application/json" \
  -d '{"url":"https://www.youtube.com/watch?v=VIDEO_ID","transcriptText":"Pega aquí la transcripción autorizada..."}'
```

Si configuras `API_SECRET`, añade:
`-H "Authorization: Bearer TU_API_SECRET"`

## Nota de costes

Las llamadas a OpenAI API pueden tener coste según el modelo y el uso. Render y OpenAI son servicios separados; revisa sus precios antes de activar el servicio.
