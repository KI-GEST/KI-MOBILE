package com.kimobile.app.device

/**
 * Indique si une activité de KI-MOBILE est actuellement visible à l'écran.
 * Mis à jour par [com.kimobile.app.MainActivity] via les cycles de vie.
 * Sert à décider si un démarrage d'activité est direct ou doit passer par une
 * notification (restrictions Android 10+ sur les démarrages en arrière-plan).
 */
object AppVisibility {
    @Volatile
    var foreground: Boolean = false
}
