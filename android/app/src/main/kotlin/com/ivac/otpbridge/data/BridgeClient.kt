package com.ivac.otpbridge.data

import com.ivac.otpbridge.BuildConfig
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class ApiResult(
    val ok: Boolean,
    val statusCode: Int,
    val message: String,
)

object BridgeClient {
    private const val TIMEOUT_MS = 8_000

    fun health(
        serverUrl: String,
        token: String = BuildConfig.DEVICE_TOKEN,
    ): ApiResult = request(
        url = "${serverUrl.trimEnd('/')}/device/health",
        method = "GET",
        token = token,
        body = null,
    )

    fun connect(
        serverUrl: String,
        phone: String,
        deviceId: String,
        token: String = BuildConfig.DEVICE_TOKEN,
    ): ApiResult {
        val payload = JSONObject()
            .put("phone", phone)
            .put("deviceId", deviceId)
            .put("appVersion", BuildConfig.VERSION_NAME)
            .toString()

        return request(
            url = "${serverUrl.trimEnd('/')}/device/connect",
            method = "POST",
            token = token,
            body = payload,
        )
    }

    fun sendOtp(
        serverUrl: String,
        phone: String,
        otp: String,
        sender: String?,
        message: String,
        token: String = BuildConfig.DEVICE_TOKEN,
    ): ApiResult {
        val payload = JSONObject()
            .put("phone", phone)
            .put("otp", otp)
            .put("sender", sender)
            .put("message", message)
            .toString()

        return request(
            url = "${serverUrl.trimEnd('/')}/device/otp",
            method = "POST",
            token = token,
            body = payload,
        )
    }

    private fun request(
        url: String,
        method: String,
        token: String,
        body: String?,
    ): ApiResult {
        val connection = (URL(url).openConnection() as HttpURLConnection).apply {
            requestMethod = method
            connectTimeout = TIMEOUT_MS
            readTimeout = TIMEOUT_MS
            setRequestProperty("X-Device-Token", token)
            setRequestProperty("Content-Type", "application/json")
        }

        return try {
            if (body != null) {
                connection.doOutput = true
                connection.outputStream.use { out ->
                    out.write(body.toByteArray(Charsets.UTF_8))
                }
            }

            val code = connection.responseCode
            val isSuccess = code in 200..299
            val stream = if (isSuccess) connection.inputStream else connection.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }
                ?.takeIf { it.isNotBlank() }
                ?: "HTTP $code"

            ApiResult(ok = isSuccess, statusCode = code, message = text)
        } finally {
            connection.disconnect()
        }
    }
}
