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
    val phone: String = "",
    val pairKey: String = "",
    val connectionState: ConnectionState = ConnectionState.IDLE,
    val statusMessage: String = "Enter your IVAC phone number and Pair Key from the dashboard.",
    val smsPermissionGranted: Boolean = false,
    val smsPermissionDenied: Boolean = false,
)

class BridgeViewModel(application: Application) : AndroidViewModel(application) {

    private val _uiState = MutableStateFlow(BridgeUiState())
    val uiState: StateFlow<BridgeUiState> = _uiState.asStateFlow()

    init {
        val saved = BridgeSettings.load(application)
        _uiState.update {
            it.copy(
                phone = saved.phone,
                pairKey = saved.pairKey,
            )
        }
    }

    fun onPhoneChange(value: String) {
        _uiState.update { it.copy(phone = value) }
    }

    fun onPairKeyChange(value: String) {
        _uiState.update { it.copy(pairKey = value.uppercase()) }
    }

    fun onSmsPermissionResult(granted: Boolean, requested: Boolean = false) {
        _uiState.update { state ->
            state.copy(
                smsPermissionGranted = granted,
                smsPermissionDenied = !granted && (requested || state.smsPermissionDenied),
            )
        }
    }

    @SuppressLint("HardwareIds")
    fun saveAndConnect(onNeedSmsPermission: () -> Unit) {
        val phone = _uiState.value.phone.trim()
        val pairKey = _uiState.value.pairKey.trim().uppercase()

        if (phone.length < 6 || pairKey.length < 4) {
            _uiState.update {
                it.copy(
                    connectionState = ConnectionState.ERROR,
                    statusMessage = "Please enter a valid IVAC phone number and Pair Key.",
                )
            }
            return
        }

        val app = getApplication<Application>()
        BridgeSettings.save(app, phone = phone, pairKey = pairKey)
        HeartbeatWorker.schedule(app)
        onNeedSmsPermission()

        val deviceId = Settings.Secure.getString(
            app.contentResolver,
            Settings.Secure.ANDROID_ID,
        ).orEmpty()

        _uiState.update {
            it.copy(
                phone = phone,
                pairKey = pairKey,
                connectionState = ConnectionState.CONNECTING,
                statusMessage = "Verifying Pair Key...",
            )
        }

        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    BridgeClient.connect(phone = phone, pairKey = pairKey, deviceId = deviceId)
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
                                statusMessage = response.message,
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

    @SuppressLint("HardwareIds")
    fun checkHealth() {
        val phone = _uiState.value.phone.trim()
        val pairKey = _uiState.value.pairKey.trim().uppercase()
        if (phone.length < 6 || pairKey.length < 4) {
            _uiState.update {
                it.copy(
                    connectionState = ConnectionState.ERROR,
                    statusMessage = "Enter your phone number and Pair Key first.",
                )
            }
            return
        }

        val app = getApplication<Application>()
        val deviceId = Settings.Secure.getString(
            app.contentResolver,
            Settings.Secure.ANDROID_ID,
        ).orEmpty()

        _uiState.update {
            it.copy(
                connectionState = ConnectionState.CONNECTING,
                statusMessage = "Checking connection...",
            )
        }

        viewModelScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching { BridgeClient.health(phone, pairKey, deviceId) }
            }

            result.fold(
                onSuccess = { response ->
                    _uiState.update {
                        it.copy(
                            connectionState = if (response.ok) ConnectionState.CONNECTED else ConnectionState.ERROR,
                            statusMessage = if (response.ok) {
                                "Bridge is healthy and authorized."
                            } else {
                                response.message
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
