# Comunidad 360 - Fase 3: autenticación

Login, hash de contraseñas, sesiones con token, rutas protegidas y cierre de sesión.
Backend Node.js + Express + TypeScript, base PostgreSQL en Aiven.

## Puesta en marcha (Windows / PowerShell)
```powershell
npm install
copy .env.example .env      # y llena el .env (ver abajo)
npm run usuarios            # prepara usuarios_sistema y crea las cuentas (docente y la tuya)
npm run dev                 # servidor en http://localhost:3000
npm run probar              # en OTRA terminal: 16 pruebas automáticas (sirven de evidencia)
```

## Qué poner en el .env
- `DATABASE_URL`: el mismo Service URI de Aiven que usaste en el ETL.
- `JWT_SECRET`: genera uno con `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`.
- `DOCENTE_USUARIO`, `DOCENTE_CORREO`, `DOCENTE_PASSWORD`: exactamente los datos de los lineamientos de entrega final.
- `ADMIN_*`: tu propia cuenta (opcional).
- Si una contraseña lleva `#`, ponla entre comillas.
- Opcional: baja el certificado CA desde la página de tu servicio en Aiven y pon su ruta en `DATABASE_CA_FILE` para que la conexión se verifique por completo.

## Qué hace cada pieza
| Requisito de la Fase 3 | Dónde está |
|---|---|
| Validar credenciales contra la base en la nube | `src/routes/auth.ts` (consulta `usuarios_sistema`) |
| Contraseñas con hash seguro | `src/seguridad.ts` (bcrypt, costo 12); `npm run usuarios -- --listar` muestra que solo se guarda el hash |
| Sesión o token | JWT firmado (HS256, 2 h) en cookie `HttpOnly`; también se acepta `Authorization: Bearer` para Postman |
| Proteger las rutas del dashboard | `requerirPagina` en `src/middleware/autenticar.ts`; `/dashboard` sin sesión manda a `/login` |
| Autenticación en endpoints REST | `requerirApi`; sin token responde 401 (probado con `/api/estado` y `/api/auth/me`) |
| Cierre de sesión | `POST /api/auth/logout`: borra la cookie e invalida el token |
| Credenciales en variables de entorno | `src/config.ts` lee todo del `.env` (no se sube a GitHub) |

Medidas extra: mensaje único para credenciales malas, límite de 10 intentos fallidos por 15 minutos,
cabeceras de seguridad (helmet), revisión de la cuenta en cada petición (si la desactivan, la sesión deja
de servir al instante) y revisión de `Origin` contra CSRF cuando la sesión viaja en cookie.

## Endpoints de esta fase
| Método y ruta | Auth | Para qué |
|---|---|---|
| `POST /api/auth/login` | no | Entra con usuario o correo y contraseña |
| `POST /api/auth/logout` | no exige | Cierra la sesión |
| `GET /api/auth/me` | sí | Datos de la sesión actual |
| `GET /api/estado` | sí | Conteos de la base (prueba de endpoint protegido) |
| `GET /health` | no | Para que la plataforma de despliegue sepa que el servidor está vivo |

## Postman
Importa `postman/Comunidad360_Fase3_Auth.postman_collection.json`, llena las variables `usuario` y `password`
y corre las 7 peticiones en orden.

## Limitaciones que conviene decir en la defensa
- Los tokens cerrados con logout se guardan en memoria: funciona con una sola instancia del servidor.
  Con varias instancias habría que moverlos a Redis o a una tabla.
- Si el servidor se reinicia, un token ya cerrado volvería a valer hasta que venza (máximo 2 h).
