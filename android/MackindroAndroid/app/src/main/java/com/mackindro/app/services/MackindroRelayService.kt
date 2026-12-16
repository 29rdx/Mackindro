package com.mackindro.app.services

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothManager
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import android.os.ParcelUuid
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import java.util.UUID

class MackindroRelayService : Service() {
    private val client = OkHttpClient()
    private var webSocket: WebSocket? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        createNotificationChannel()
        val notification = Notification.Builder(this, CHANNEL_ID)
            .setContentTitle("Mackindro E2EE Continuity")
            .setContentText("Connected securely to MacBook")
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .build()
        try {
            startForeground(101, notification)
        } catch (_: Exception) {
            // Avoid crashing if foreground service restrictions apply
        }

        val relayUrl = intent?.getStringExtra("relayUrl")
        val token = intent?.getStringExtra("token")
        val deviceId = intent?.getStringExtra("deviceId")

        if (!relayUrl.isNullOrBlank() && !token.isNullOrBlank() && !deviceId.isNullOrBlank()) {
            connectRelay(relayUrl, token, deviceId)
        }
        startBleAdvertising()
        return START_STICKY
    }

    private fun connectRelay(relayUrl: String, token: String, deviceId: String) {
        val wsUrl = relayUrl
            .replace("https://", "wss://")
            .replace("http://", "ws://") + "/ws/relay?deviceId=$deviceId&token=$token"
        val req = Request.Builder().url(wsUrl).build()
        webSocket = client.newWebSocket(req, object : WebSocketListener() {
            override fun onMessage(webSocket: WebSocket, text: String) {
                // Handle encrypted clipboard, file_chunk, input_event, unlock_request, media_control
            }
        })
    }

    private fun startBleAdvertising() {
        val btManager = getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
        val adapter: BluetoothAdapter = btManager?.adapter ?: return
        val advertiser = adapter.bluetoothLeAdvertiser ?: return

        val settings = AdvertiseSettings.Builder()
            .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_BALANCED)
            .setConnectable(true)
            .build()
        val data = AdvertiseData.Builder()
            .setIncludeDeviceName(true)
            .addServiceUuid(ParcelUuid(SERVICE_UUID))
            .build()

        try {
            advertiser.startAdvertising(settings, data, object : AdvertiseCallback() {})
        } catch (_: SecurityException) {
            // Handled when runtime Bluetooth permissions are granted by user
        }
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Mackindro Continuity",
                NotificationManager.IMPORTANCE_LOW
            )
            getSystemService(NotificationManager::class.java).createNotificationChannel(channel)
        }
    }

    override fun onDestroy() {
        webSocket?.close(1000, "Service stopped")
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    companion object {
        const val CHANNEL_ID = "mackindro_relay"
        val SERVICE_UUID: UUID = UUID.fromString("6E400001-B5A3-F393-E0A9-E50E24DCCA9E")
    }
}
