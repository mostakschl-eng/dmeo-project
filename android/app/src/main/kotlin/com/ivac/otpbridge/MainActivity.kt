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
    )

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions(),
    ) {
        viewModel.onSmsPermissionResult(hasSmsPermissions(), requested = true)
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        setContent {
            BridgeTheme {
                val state by viewModel.uiState.collectAsStateWithLifecycle()
                BridgeScreen(
                    state = state,
                    onPhoneChange = viewModel::onPhoneChange,
                    onPairKeyChange = viewModel::onPairKeyChange,
                    onSaveAndConnect = {
                        viewModel.saveAndConnect(onNeedSmsPermission = ::ensureSmsPermissions)
                    },
                    onDisconnect = viewModel::disconnect,
                    onRequestSmsPermission = ::ensureSmsPermissions,
                )
            }
        }
    }

    override fun onResume() {
        super.onResume()
        viewModel.onSmsPermissionResult(hasSmsPermissions())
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
