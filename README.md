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
