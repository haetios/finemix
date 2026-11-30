/** Applique le thème choisi sur cet appareil dès le démarrage (cf. `useTheme`). */
export default defineNuxtPlugin(() => {
  useTheme().apply()
})
