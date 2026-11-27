const form = document.getElementById("form-login");
const mensaje = document.getElementById("mensaje");
const botonEntrar = document.getElementById("entrar");
const campoClave = document.getElementById("password");
const botonVer = document.getElementById("ver-clave");

botonVer.addEventListener("click", () => {
  const oculta = campoClave.type === "password";
  campoClave.type = oculta ? "text" : "password";
  botonVer.textContent = oculta ? "Ocultar" : "Mostrar";
  botonVer.setAttribute("aria-pressed", String(oculta));
});

form.addEventListener("submit", async (evento) => {
  evento.preventDefault();
  mensaje.textContent = "";

  const usuario = form.usuario.value.trim();
  const password = form.password.value;
  if (!usuario || !password) {
    mensaje.textContent = "Escribe tu usuario (o correo) y tu contraseña.";
    return;
  }

  botonEntrar.disabled = true;
  botonEntrar.textContent = "Entrando...";

  try {
    const respuesta = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usuario, password }),
    });
    const datos = await respuesta.json().catch(() => ({}));

    if (respuesta.ok) {
      window.location.assign("/dashboard");
      return;
    }
    mensaje.textContent = datos.error || "No se pudo iniciar sesión.";
    campoClave.select();
  } catch {
    mensaje.textContent = "No hay conexión con el servidor. Revisa tu internet e inténtalo de nuevo.";
  }

  botonEntrar.disabled = false;
  botonEntrar.textContent = "Entrar";
});
