package com.ivac.otpbridge.sms

import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Settings
import android.provider.Telephony
import android.util.Log
import com.ivac.otpbridge.data.BridgeClient
import com.ivac.otpbridge.data.BridgeSettings
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

class SmsReceiver : BroadcastReceiver() {

    @SuppressLint("HardwareIds")
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return

        val parts = Telephony.Sms.Intents.getMessagesFromIntent(intent)
        if (parts.isNullOrEmpty()) return

        val message = parts.joinToString(separator = "") { it.messageBody.orEmpty() }
        val sender = parts.firstOrNull()?.originatingAddress

        if (!RELEVANT_SMS_REGEX.containsMatchIn(message)) return
        val otp = OtpParser.extract(message) ?: return

        val pendingResult = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                val config = BridgeSettings.load(context)
                if (!config.isConnected || config.phone.isBlank() || config.pairKey.isBlank()) return@launch

                val deviceId = Settings.Secure.getString(
                    context.contentResolver,
                    Settings.Secure.ANDROID_ID,
                ).orEmpty()

                var result = BridgeClient.sendOtp(
                    phone = config.phone,
                    pairKey = config.pairKey,
                    deviceId = deviceId,
                    otp = otp,
                    sender = sender,
                    message = message,
                )

                var retries = 0
                while (!result.ok && result.statusCode >= 500 && retries < MAX_RETRIES) {
                    delay(RETRY_DELAY_MS)
                    result = BridgeClient.sendOtp(
                        phone = config.phone,
                        pairKey = config.pairKey,
                        deviceId = deviceId,
                        otp = otp,
                        sender = sender,
                        message = message,
                    )
                    retries++
                }

                if (result.ok) {
                    Log.i(TAG, "OTP delivered to Supabase")
                } else {
                    Log.w(TAG, "OTP rejected: ${result.message}")
                }
            } catch (e: Exception) {
                Log.e(TAG, "OTP delivery failed", e)
            } finally {
                pendingResult.finish()
            }
        }
    }

    companion object {
        private const val TAG = "IvacOtpBridge"
        private const val MAX_RETRIES = 3
        private const val RETRY_DELAY_MS = 2_000L

        private val RELEVANT_SMS_REGEX = Regex(
            pattern = """(ivac|otp|one[ -]?time|verification|verify|code|পাসকোড|কোড)""",
            option = RegexOption.IGNORE_CASE,
        )
    }
}
