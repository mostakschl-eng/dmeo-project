package com.ivac.otpbridge.ui

import android.annotation.SuppressLint
import android.app.Application
import android.provider.Settings
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.ivac.otpbridge.data.BridgeClient
import com.ivac.otpbridge.data.BridgeSettings
import com.ivac.otpbridge.data.HeartbeatWorker
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

enum class ConnectionState {
    IDLE,
    CONNECTING,
    CONNECTED,
    ERROR,
}

data class BridgeUiState(
    val serverUrl: String = "",
    val phone: String = "",
    val connectionState: ConnectionState = ConnectionState.IDLE,
    val statusMessage: String = "Enter your server URL and IVAC phone number to connect.",
    val smsPermissionGranted: Boolean = false,
)

class BridgeViewModel(application: Application) : AndroidViewModel(application) {

    private val _uiState = MutableStateFlow(BridgeUiState())
    val uiState: StateFlow<BridgeUiState> = _uiState.asStateFlow()

    init {
        val saved = BridgeSettings.load(application)
        _uiState.update {
            it.copy(
                serverUrl = saved.serverUrl,
                phone = saved.phone,
            )
        }
    }

    fun onServerUrlChange(value: String) {
        _uiState.update { it.copy(serverUrl = value) }
    }

    fun onPhoneChange(value: String) {
        _uiState.update { it.copy(phone = value) }
    }

    fun onSmsPermissionResult(granted: Boolean) {
        _uiState.update {
            it.copy(
                smsPermissionGranted = granted,
                statusMessage = if (granted) {
                    "SMS permission granted. Waiting for matching OTP."
                } else {
                    "SMS permission denied. Automatic OTP forwarding is disabled."
                },
            )
        }
    }

    @SuppressLint("HardwareIds")
    fun saveAndConnect(onNeedSmsPermission: () -> Unit) {
        val url = _uiState.value.serverUrl.trim().trimEnd('/')
        val phone = _uiState.value.phone.trim()

        if (!url.startsWith("http", ignoreCase = true) || phone.length < 6) {
            _uiState.update {
                it.copy(
                    connectionState = ConnectionState.ERROR,
                    statusMessage = "Please enter a valid http(s) server URL and IVAC phone number.",
                )
            }
            return
        }

        val app = getApplication<Application>()
        BridgeSettings.save(app, url, phone)
        HeartbeatWorker.schedule(app)
        onNeedSmsPermission()

        val deviceId = Settings.Secure.getString(
            app.contentResolver,
            Settings.Secure.ANDROID_ID,
        ).orEmpty()

        _uiState.update {
            it.copy(
                serverUrl = url,
                phone = phone,
                connectionState = ConnectionState.CONNECTING,
                statusMessage = "Connecting to server...",
            )
        }

        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    BridgeClient.connect(serverUrl = url, phone = phone, deviceId = deviceId)
                }
            }

            result.fold(
                onSuccess = { response ->
                    _uiState.update {
                        if (response.ok) {
                            it.copy(
                                connectionState = ConnectionState.CONNECTED,
                                statusMessage = "Connected! 15-minute heartbeat & OTP bridge active.",
                            )
                        } else {
                            it.copy(
                                connectionState = ConnectionState.ERROR,
                                statusMessage = "Server rejected (${response.statusCode}): ${response.message}",
                            )
                        }
                    }
                },
                onFailure = { err ->
                    _uiState.update {
                        it.copy(
                            connectionState = ConnectionState.ERROR,
                            statusMessage = "Connection failed: ${err.localizedMessage ?: "Unknown error"}",
                        )
                    }
                },
            )
        }
    }

    fun checkHealth() {
        val url = _uiState.value.serverUrl.trim().trimEnd('/')
        if (!url.startsWith("http", ignoreCase = true)) {
            _uiState.update {
                it.copy(
                    connectionState = ConnectionState.ERROR,
                    statusMessage = "Enter a valid server URL first.",
                )
            }
            return
        }

        _uiState.update {
            it.copy(
                connectionState = ConnectionState.CONNECTING,
                statusMessage = "Checking server health...",
            )
        }

        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching { BridgeClient.health(url) }
            }

            result.fold(
                onSuccess = { response ->
                    _uiState.update {
                        it.copy(
                            connectionState = if (response.ok) ConnectionState.CONNECTED else ConnectionState.ERROR,
                            statusMessage = if (response.ok) {
                                "Server is healthy (${response.statusCode})."
                            } else {
                                "Health check failed (${response.statusCode}): ${response.message}"
                            },
                        )
                    }
                },
                onFailure = { err ->
                    _uiState.update {
                        it.copy(
                            connectionState = ConnectionState.ERROR,
                            statusMessage = "Health check error: ${err.localizedMessage ?: "Unreachable"}",
                        )
                    }
                },
            )
        }
    }
}
