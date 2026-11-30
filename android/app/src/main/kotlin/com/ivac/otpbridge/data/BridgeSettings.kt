package com.ivac.otpbridge.data

import android.content.Context

data class BridgeConfigData(
    val serverUrl: String = "",
    val phone: String = "",
)

object BridgeSettings {
    private const val PREFS_NAME = "bridge_config"
    private const val KEY_SERVER = "server"
    private const val KEY_PHONE = "phone"

    fun save(context: Context, serverUrl: String, phone: String) {
        val normalizedServer = serverUrl.trim().trimEnd('/')
        val normalizedPhone = phone.trim()
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_SERVER, normalizedServer)
            .putString(KEY_PHONE, normalizedPhone)
            .apply()
    }

    fun load(context: Context): BridgeConfigData {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return BridgeConfigData(
            serverUrl = prefs.getString(KEY_SERVER, "").orEmpty(),
            phone = prefs.getString(KEY_PHONE, "").orEmpty(),
        )
    }
}
