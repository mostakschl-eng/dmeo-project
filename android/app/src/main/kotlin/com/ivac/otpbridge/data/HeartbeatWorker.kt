package com.ivac.otpbridge.data

import android.annotation.SuppressLint
import android.content.Context
import android.provider.Settings
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit

class HeartbeatWorker(
    context: Context,
    params: WorkerParameters,
) : CoroutineWorker(context, params) {

    @SuppressLint("HardwareIds")
    override suspend fun doWork(): Result {
        val config = BridgeSettings.load(applicationContext)
        if (config.serverUrl.isBlank() || config.phone.isBlank()) {
            return Result.success()
        }

        val deviceId = Settings.Secure.getString(
            applicationContext.contentResolver,
            Settings.Secure.ANDROID_ID,
        ).orEmpty()

        return withContext(Dispatchers.IO) {
            runCatching {
                val response = BridgeClient.connect(
                    serverUrl = config.serverUrl,
                    phone = config.phone,
                    deviceId = deviceId,
                )
                if (response.ok) Result.success() else Result.retry()
            }.getOrElse {
                Result.retry()
            }
        }
    }

    companion object {
        private const val WORK_NAME = "ivac-device-heartbeat"

        fun schedule(context: Context) {
            val request = PeriodicWorkRequestBuilder<HeartbeatWorker>(15, TimeUnit.MINUTES).build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(
                WORK_NAME,
                ExistingPeriodicWorkPolicy.UPDATE,
                request,
            )
        }
    }
}
