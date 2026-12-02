package com.ivac.otpbridge.data

import android.content.Context

data class BridgeConfigData(
    val phone: String = "",
    val pairKey: String = "",
)

object BridgeSettings {
    private const val PREFS_NAME = "bridge_config"
    private const val KEY_PHONE = "phone"
    private const val KEY_PAIR_KEY = "pair_key"

    fun save(context: Context, phone: String, pairKey: String) {
        val normalizedPhone = phone.trim()
        val normalizedKey = pairKey.trim().uppercase()
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            .edit()
            .putString(KEY_PHONE, normalizedPhone)
            .putString(KEY_PAIR_KEY, normalizedKey)
            .apply()
    }

    fun load(context: Context): BridgeConfigData {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        return BridgeConfigData(
            phone = prefs.getString(KEY_PHONE, "").orEmpty(),
            pairKey = prefs.getString(KEY_PAIR_KEY, "").orEmpty(),
        )
    }
}
