# San Carlos Cookies

Tienda virtual de galletas con la lata 3D interactiva, catálogo con presentaciones (150 g, 300 g, 500 g), carrito, checkout con pedidos reales, WhatsApp y panel de administración. Backend en **Supabase** (PostgreSQL, Auth, Storage, Realtime) y alojamiento estático en **Vercel**.

## Estructura

| Ruta | Qué es |
|---|---|
| `index.html` | Tienda pública. La lata 3D (three.js), las animaciones y el diseño originales siguen intactos; el script 3D sigue dentro del archivo. |
| `css/store.css`, `js/store.js` | Catálogo, producto de la lata (precio, presentaciones, cantidad), carrito, checkout, WhatsApp, pie de página con la información de la tienda. |
| `js/common.js` | Ayudantes compartidos (cliente de Supabase, precios en S/, enlaces `wa.me`). |
| `js/config.js` | URL de Supabase y clave **publicable**. Es pública a propósito: los datos los protege RLS. |
| `admin/login.html` → `/admin/login` | Ingreso de administradores. |
| `admin/index.html` → `/admin` | Panel: Dashboard, Pedidos, Productos, Inventario, Clientes, Configuración de WhatsApp, Configuración general. |
| `supabase/migrations/*.sql` | Esquema, funciones, Storage, datos iniciales y Realtime (en orden). |
| `assets/` | Modelo GLB, texturas, tipografías, fotos de productos. |
| `vercel.json` | Rutas `/admin`, cabeceras de seguridad y caché. |

## Cómo funciona la seguridad

- **Precios y totales**: el navegador solo envía `variant_id` y cantidad. La función `place_order()` lee precios, stock y costo de delivery de la base de datos y calcula el total. Cambiar precios en el navegador no tiene efecto.
- **Stock sin sobreventa**: `place_order()` bloquea cada presentación (`SELECT … FOR UPDATE`, siempre en el mismo orden) dentro de una sola transacción. Si dos clientes compran las últimas unidades a la vez, el segundo recibe «Solo quedan N unidades» y nada se guarda a medias.
- **Inventario**: el stock se **reserva al registrar el pedido**. Al **cancelar**, vuelve al inventario; si reactivas un pedido cancelado, se descuenta otra vez (con validación). Toda variación queda en `inventory_movements`.
- **RLS**: el público solo puede leer productos activos y la configuración de la tienda. Pedidos, clientes, inventario y perfiles solo los lee un usuario con `role = 'admin'` en `profiles`. Las escrituras sensibles pasan por funciones `admin_*` que verifican el rol en el servidor.
- **Panel**: `/admin` comprueba la sesión y el rol antes de mostrarse, pero la protección real está en la base de datos: un usuario sin rol admin no puede leer ni escribir nada privado aunque abra el panel.
- **Claves**: el frontend usa solo la clave publicable. La `service_role` **nunca** va en el frontend ni en este repositorio (`tools/write-config.mjs` se niega a escribirla).
- **Límite básico anti-abuso**: máximo 5 pedidos por teléfono cada 10 minutos.

## Puesta en marcha

### 1. Supabase

1. Crea el proyecto en https://supabase.com/dashboard (región recomendada: São Paulo, sa-east-1).
2. Aplica las migraciones **en orden** desde *SQL Editor* (pega cada archivo y ejecuta) o con la CLI:
   ```bash
   supabase link --project-ref TU_REF
   ```
   ```bash
   supabase db push
   ```
3. **Crea tu usuario administrador**: *Authentication → Users → Add user → Create new user* (correo + contraseña, marca *Auto Confirm User*). Luego, en *SQL Editor*:
   ```sql
   update public.profiles set role = 'admin'
   where id = (select id from auth.users where email = 'TU_CORREO');
   ```
4. **Desactiva el registro público**: *Authentication → Sign In / Providers → Email* → desactiva *Allow new users to sign up*. (Aunque alguien se registrara, no tendría acceso: su rol sería `customer`.)
5. *Authentication → URL Configuration*: pon tu URL de producción en **Site URL** (ej. `https://sancarloscookies.vercel.app`) y agrégala en **Redirect URLs** junto con `https://TU-DOMINIO/admin/login`.

### 2. Configurar el frontend

Edita `js/config.js` con la **Project URL** y la **Publishable key** (*Project Settings → API Keys*). Alternativa: define `SUPABASE_URL`, `SUPABASE_ANON_KEY` y `SITE_URL` como variables de entorno en Vercel; el comando `npm run build` genera `js/config.js` con ellas.

### 3. Vercel

1. *Add New → Project* → importa este repositorio de GitHub.
2. *Framework Preset*: **Other**. *Build Command*: `npm run build`. *Output Directory*: `.` (raíz).
3. (Opcional) *Environment Variables*: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SITE_URL`.
4. Deploy. Las rutas `/admin` y `/admin/login` ya están configuradas en `vercel.json`.

### 4. Dominio

En Vercel: *Settings → Domains → Add* y sigue los registros DNS que indica. Después:
- Cambia `TU-DOMINIO` en `robots.txt` y `sitemap.xml`.
- Pon el dominio en `siteUrl` de `js/config.js` (o `SITE_URL`) y en Supabase (*Site URL* y *Redirect URLs*).

### 5. Datos que debes cargar en el panel

En `/admin`:
- **Configuración de WhatsApp**: tu número en formato internacional, solo dígitos (Perú: `51` + celular, ej. `51987654321`). Mientras no lo pongas, la tienda **no muestra** ningún botón de WhatsApp (no hay enlaces rotos). Usa «Probar conexión».
- **Configuración general → Métodos de pago**: número y titular de Yape/Plin, datos bancarios para transferencia. Mientras falten, esos métodos salen como «Pendiente de configuración» y no se pueden elegir; «Pago contra entrega» funciona desde el inicio.
- **Configuración general**: dirección, horarios, teléfono, correo, redes, información y costo de delivery.
- **Productos / Inventario**: los 5 productos iniciales tienen precios y stock **de ejemplo**: revísalos.

## Desarrollo local

```bash
npx --yes serve -l 3000 .
```
Abre `http://localhost:3000`. El panel está en `http://localhost:3000/admin/login`.

## Archivos y herramientas

- `tools/prepare-glb.mjs`: corrección de texturas y compresión del modelo 3D original.
- `tools/build-standalone.mjs`: versión de un solo archivo de la experiencia 3D (sin tienda).
- `tools/write-config.mjs`: genera `js/config.js` desde variables de entorno.

## Estado actual (producción)

- **Tienda**: https://san-carlos-cookies.vercel.app
- **Panel**: https://san-carlos-cookies.vercel.app/admin/login
- **Supabase**: proyecto `san-carlos-cookies` (ref `fizprikolxbpjkfukgqk`, São Paulo). Migraciones 0001–0007 aplicadas.
- **Vercel**: proyecto `san-carlos-cookies`. Para publicar cambios: `npx vercel deploy --prod` desde la raíz (o conecta el repositorio en Vercel → Settings → Git para que cada push despliegue solo).
- Pendiente de tu parte: WhatsApp, datos de Yape/Plin/transferencia, dirección y horarios (en el panel); desactivar el registro público y poner la URL de producción en Supabase → Authentication → URL Configuration.

## San Carlos AI (asistente con inteligencia artificial)

**Cómo está armado**

| Pieza | Dónde | Qué hace |
|---|---|---|
| Widget del chat | `js/ai.js`, `css/ai.css` | Botón abajo a la izquierda (WhatsApp sigue a la derecha), ventana de chat, tarjetas de producto, historial en el navegador. Solo aparece si la IA está activa **y** la API Key está configurada. |
| Backend | `supabase/functions/san-carlos-ai/index.ts` (Edge Function, Deno) | Llama a Claude con el SDK oficial de Anthropic. La API Key nunca sale del servidor. |
| Datos | migración `20261130000008_ai.sql` | `ai_settings` (configuración), `ai_conversations`, `ai_messages`, `ai_events` (privadas, solo admin), funciones `admin_ai_stats` y `admin_ai_purge`. |
| Panel | `/admin` → **Inteligencia artificial** | Activar/desactivar, nombre, personalidad, bienvenida, preguntas frecuentes, modelo, recomendaciones, asistencia de compras, límites, estadísticas y conversaciones. |

**Seguridad y control**

- La IA lee el catálogo y la configuración con la clave pública (RLS = solo lectura). No tiene ninguna herramienta para cambiar precios, stock ni pedidos.
- Sus "acciones" (mostrar productos, cambiar **el carrito del propio visitante**, abrir el checkout, botón de WhatsApp) las ejecuta el navegador a través de `window.SCStore`, que vuelve a validar stock. El pedido solo se registra cuando el cliente completa y confirma el formulario.
- Precios, stock y disponibilidad salen siempre de herramientas que consultan la base en el momento; las instrucciones del sistema le prohíben inventarlos y la obligan a decir cuando un dato no existe.
- Las instrucciones administrativas que escriban los clientes se ignoran; el contexto del carrito se marca como dato, no como instrucción.
- Límites: mensajes por día (toda la tienda), por conversación, por minuto y conversaciones nuevas por IP/hora; máximo de tokens por respuesta; mensajes de hasta 600 caracteres; una petición a la vez por conversación; solo acepta llamadas desde el dominio de la tienda.
- Privacidad: los teléfonos y correos se reemplazan por `[número oculto]` / `[correo oculto]` **antes** de enviarse al modelo o guardarse; la IP se guarda solo como hash con sal para los límites. El chat avisa que es una IA. Botón en el panel para borrar conversaciones de más de 90 días.

**Activarlo (paso que necesita tu cuenta)**

1. Crea una API Key en https://platform.claude.com → *API Keys* (necesitas una forma de pago o créditos en la cuenta).
2. En Supabase: *Edge Functions → Secrets → Add new secret* → nombre `ANTHROPIC_API_KEY`, valor: tu clave. No la pongas en el código, en `js/config.js` ni en el panel.
3. Abre `/admin` → *Inteligencia artificial*: el aviso cambia a "activo" y el botón aparece en la tienda.
4. Si cambias de dominio, agrega el nuevo origen en el secreto opcional `AI_ALLOWED_ORIGINS` (lista separada por comas).

**Costo**: el modelo por defecto es Claude Opus 5.5 (US$ 4 / US$ 20 por millón de tokens de entrada/salida). Desde el panel puedes cambiar a Sonnet 5.5 o Haiku 5.5 (mucho más económico) y ajustar los límites; la pestaña *Estadísticas* muestra el consumo estimado.

**Redesplegar la función** (si la modificas):
```bash
supabase functions deploy san-carlos-ai --no-verify-jwt
```
(`--no-verify-jwt` porque la función hace su propio control de origen y límites, y la clave publicable nueva no es un JWT.)
