package com.ivac.otpbridge.data

import android.content.Context

data class BridgeConfigData(
    val phone: String = "",
    val pairKey: String = "",
    val isConnected: Boolean = false,
)

object BridgeSettings {
    private const val PREFS_NAME = "bridge_config"
    private const val KEY_PHONE = "phone"
    private const val KEY_PAIR_KEY = "pair_key"
    private const val KEY_CONNECTED = "is_connected"

    fun save(context: Context, phone: String, pairKey: String, isConnected: Boolean? = null) {
        val normalizedPhone = phone.trim()
        val normalizedKey = pairKey.trim().uppercase()
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .apply {
                putString(KEY_PHONE, normalizedPhone)
                putString(KEY_PAIR_KEY, normalizedKey)
                if (isConnected != null) {
                    putBoolean(KEY_CONNECTED, isConnected)
                }
            }
            .apply()
    }

    fun setConnected(context: Context, connected: Boolean) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putBoolean(KEY_CONNECTED, connected)
            .apply()
    }

    fun load(context: Context): BridgeConfigData {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return BridgeConfigData(
            phone = prefs.getString(KEY_PHONE, "").orEmpty(),
            pairKey = prefs.getString(KEY_PAIR_KEY, "").orEmpty(),
            isConnected = prefs.getBoolean(KEY_CONNECTED, false),
        )
    }
}
