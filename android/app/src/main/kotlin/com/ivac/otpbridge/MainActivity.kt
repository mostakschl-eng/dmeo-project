package com.ivac.otpbridge

import android.Manifest
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.runtime.getValue
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.ivac.otpbridge.ui.BridgeScreen
import com.ivac.otpbridge.ui.BridgeTheme
import com.ivac.otpbridge.ui.BridgeViewModel

class MainActivity : ComponentActivity() {

    private val viewModel: BridgeViewModel by viewModels()

    private val smsPermissions = arrayOf(
        Manifest.permission.RECEIVE_SMS,
        Manifest.permission.READ_SMS,
    )

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) { results ->
        val granted = results.values.all { it }
        viewModel.onSmsPermissionResult(granted)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        viewModel.onSmsPermissionResult(hasSmsPermissions())

        setContent {
            BridgeTheme {
                val state by viewModel.uiState.collectAsStateWithLifecycle()
                BridgeScreen(
                    state = state,
                    onServerUrlChange = viewModel::onServerUrlChange,
                    onPhoneChange = viewModel::onPhoneChange,
                    onSaveAndConnect = {
                        viewModel.saveAndConnect(onNeedSmsPermission = ::ensureSmsPermissions)
                    },
                    onRequestSmsPermission = ::ensureSmsPermissions,
                )
            }
        }
    }

    private fun hasSmsPermissions(): Boolean = smsPermissions.all { permission ->
        ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED
    }

    private fun ensureSmsPermissions() {
        if (!hasSmsPermissions()) {
            permissionLauncher.launch(smsPermissions)
        }
    }
}
