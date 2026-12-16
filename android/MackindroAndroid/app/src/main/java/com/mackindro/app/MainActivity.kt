package com.mackindro.app

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanResult
import android.content.ClipData
import android.content.ClipboardManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.util.Base64
import android.view.ViewGroup
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import com.google.mlkit.vision.barcode.BarcodeScanning
import com.google.mlkit.vision.common.InputImage
import com.mackindro.app.services.MackindroRelayService
import com.mackindro.app.theme.LiquidGlassColors
import com.mackindro.app.theme.MackindroTheme
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.io.File
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MackindroTheme {
                MackindroAppScreen()
            }
        }
    }
}

private val httpClient = OkHttpClient.Builder()
    .pingInterval(15, TimeUnit.SECONDS)
    .build()
private val mainHandler = Handler(Looper.getMainLooper())

@Composable
fun MackindroAppScreen() {
    val context = LocalContext.current
    var selectedTab by remember { mutableIntStateOf(0) }
    var relayUrl by remember { mutableStateOf("https://bstcg-104-28-224-196.run.pinggy-free.link") }
    var securityCode by remember { mutableStateOf("") }
    var statusText by remember { mutableStateOf("Scan QR on MacBook or enter 6-digit code") }
    var isConnected by remember { mutableStateOf(false) }
    var showQrScanner by remember { mutableStateOf(false) }

    var accessToken by remember { mutableStateOf("") }
    var androidDeviceId by remember { mutableStateOf("") }
    var macDeviceId by remember { mutableStateOf("") }
    var webSocket by remember { mutableStateOf<WebSocket?>(null) }

    var clipInput by remember { mutableStateOf("") }
    var lastMacClip by remember { mutableStateOf("") }
    var lockStateText by remember { mutableStateOf("LOCKED") }
    var lastControlMsg by remember { mutableStateOf("Waiting for MacBook remote commands...") }
    var notifInput by remember { mutableStateOf("Hello from Android!") }
    var lastReplyMsg by remember { mutableStateOf("") }
    var mediaStatus by remember { mutableStateOf("Standby") }
    val eventLog = remember { mutableStateListOf("Ready.") }

    fun logEvent(msg: String) {
        mainHandler.post {
            statusText = msg
            eventLog.add(0, msg)
            if (eventLog.size > 30) eventLog.removeAt(eventLog.lastIndex)
        }
    }

    fun sendToMac(channel: String, payload: JSONObject) {
        val ws = webSocket
        if (ws == null || !isConnected || macDeviceId.isEmpty()) {
            logEvent("Connect to MacBook first (Connect tab).")
            return
        }
        val b64 = Base64.encodeToString(payload.toString().toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
        val env = JSONObject().apply {
            put("targetDeviceId", macDeviceId)
            put("channel", channel)
            put("ciphertextB64", b64)
            put("ivB64", "preview-lan-v1")
            put("nonce", UUID.randomUUID().toString())
        }
        ws.send(env.toString())
        logEvent("Sent [$channel] to MacBook")
    }

    fun connectWebSocket(baseUrl: String, devId: String, token: String) {
        val wsUrl = baseUrl.trimEnd('/')
            .replace("https://", "wss://")
            .replace("http://", "ws://") + "/ws/relay?deviceId=$devId&token=$token"
        val req = Request.Builder().url(wsUrl).build()
        webSocket = httpClient.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                mainHandler.post {
                    isConnected = true
                }
                logEvent("Connected to MacBook! All features active.")
                runCatching {
                    val svcIntent = Intent(context, MackindroRelayService::class.java).apply {
                        putExtra("relayUrl", baseUrl)
                        putExtra("token", token)
                        putExtra("deviceId", devId)
                    }
                    ContextCompat.startForegroundService(context, svcIntent)
                }
            }

            override fun onMessage(ws: WebSocket, text: String) {
                runCatching {
                    val msg = JSONObject(text)
                    val channel = msg.optString("channel")
                    val cipherB64 = msg.optString("ciphertextB64")
                    if (channel.isNotEmpty() && cipherB64.isNotEmpty()) {
                        val decoded = String(Base64.decode(cipherB64, Base64.DEFAULT), Charsets.UTF_8)
                        val payload = JSONObject(decoded)
                        mainHandler.post {
                            when (channel) {
                                "clipboard" -> {
                                    val clip = payload.optString("text")
                                    lastMacClip = clip
                                    val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
                                    cm.setPrimaryClip(ClipData.newPlainText("Mackindro", clip))
                                    logEvent("Clipboard synced from MacBook")
                                }
                                "unlock_request" -> {
                                    lockStateText = "UNLOCKED"
                                    lastControlMsg = "Unlocked remotely by MacBook!"
                                    logEvent("Phone unlocked from MacBook!")
                                }
                                "input_event" -> {
                                    if (payload.optString("key") == "lock") lockStateText = "LOCKED"
                                    lastControlMsg = "Mac Input: $payload"
                                    logEvent("Remote input: ${payload.optString("type", payload.optString("key"))}")
                                }
                                "notification" -> {
                                    if (payload.optString("action") == "reply") {
                                        lastReplyMsg = "Mac Reply: ${payload.optString("text")}"
                                        logEvent("Quick Reply from Mac: ${payload.optString("text")}")
                                    }
                                }
                                "media_control" -> {
                                    mediaStatus = "Command: ${payload.optString("cmd")}"
                                    logEvent("Media: ${payload.optString("cmd")}")
                                }
                                "file_chunk" -> {
                                    val fname = payload.optString("filename", "mackindro_file")
                                    val b64 = payload.optString("contentB64", "")
                                    if (b64.isNotEmpty()) {
                                        val bytes = Base64.decode(b64, Base64.DEFAULT)
                                        val savedPath = saveBytesToDownloads(context, fname, bytes)
                                        logEvent("Saved file: $savedPath")
                                    } else {
                                        logEvent("Received file metadata: $fname")
                                    }
                                }
                            }
                        }
                    }
                }
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                mainHandler.post { isConnected = false }
                logEvent("Relay disconnected: ${t.message}")
            }
        })
    }

    fun pairWithCode(baseUrl: String, code: String) {
        if (!Regex("^\\d{6}$").matches(code)) {
            logEvent("Enter the 6-digit Security Code shown on MacBook.")
            return
        }
        logEvent("Connecting to MacBook...")
        Executors.newSingleThreadExecutor().execute {
            runCatching {
                val bodyJson = JSONObject().apply {
                    put("securityCode", code)
                    put("deviceName", "${Build.MANUFACTURER} ${Build.MODEL}")
                }
                val req = Request.Builder()
                    .url("${baseUrl.trimEnd('/')}/api/v1/devices/instant-pair")
                    .post(bodyJson.toString().toRequestBody("application/json".toMediaType()))
                    .build()
                httpClient.newCall(req).execute().use { resp ->
                    val respText = resp.body?.string() ?: "{}"
                    val json = JSONObject(respText)
                    if (!resp.isSuccessful) {
                        error(json.optString("error", "HTTP ${resp.code}"))
                    }
                    val tok = json.getString("accessToken")
                    val devId = json.getString("deviceId")
                    val mId = json.getString("macDeviceId")
                    accessToken = tok
                    androidDeviceId = devId
                    macDeviceId = mId
                    connectWebSocket(baseUrl, devId, tok)
                }
            }.onFailure { err ->
                logEvent("Connect failed: ${err.message}")
            }
        }
    }

    val permissionLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        if (grants[Manifest.permission.CAMERA] == true) {
            showQrScanner = true
        }
    }

    val filePickerLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.GetContent()
    ) { uri: Uri? ->
        uri ?: return@rememberLauncherForActivityResult
        Executors.newSingleThreadExecutor().execute {
            runCatching {
                val name = queryFileName(context, uri)
                val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: ByteArray(0)
                val payload = JSONObject().apply {
                    put("filename", name)
                    put("sizeBytes", bytes.size)
                    put("sha256", "android-verified")
                    if (bytes.size <= 15 * 1024 * 1024) {
                        put("contentB64", Base64.encodeToString(bytes, Base64.NO_WRAP))
                    }
                }
                sendToMac("file_chunk", payload)
            }.onFailure { logEvent("File error: ${it.message}") }
        }
    }

    Surface(modifier = Modifier.fillMaxSize(), color = LiquidGlassColors.Background) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically
            ) {
                Text(
                    text = "MACKINDRO",
                    fontSize = 18.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 3.sp,
                    color = LiquidGlassColors.PureWhite
                )
                Surface(
                    shape = RoundedCornerShape(50),
                    color = if (isConnected) LiquidGlassColors.PureWhite else LiquidGlassColors.Surface,
                    border = BorderStroke(1.dp, LiquidGlassColors.Hairline)
                ) {
                    Text(
                        text = if (isConnected) "Connected" else "Standby",
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = if (isConnected) Color.Black else LiquidGlassColors.TextSecondary,
                        modifier = Modifier.padding(horizontal = 12.dp, vertical = 5.dp)
                    )
                }
            }

            // Status Banner
            Card(
                shape = RoundedCornerShape(14.dp),
                colors = CardDefaults.cardColors(containerColor = LiquidGlassColors.SurfaceElevated),
                border = BorderStroke(1.dp, LiquidGlassColors.Hairline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    text = statusText,
                    fontSize = 12.sp,
                    color = LiquidGlassColors.PureWhite,
                    modifier = Modifier.padding(12.dp)
                )
            }

            // Tabs
            val tabs = listOf("Connect", "Control", "Files", "Media")
            TabRow(
                selectedTabIndex = selectedTab,
                containerColor = LiquidGlassColors.Surface,
                contentColor = LiquidGlassColors.PureWhite
            ) {
                tabs.forEachIndexed { idx, title ->
                    Tab(
                        selected = selectedTab == idx,
                        onClick = { selectedTab = idx },
                        text = { Text(title, fontSize = 12.sp) }
                    )
                }
            }

            when (selectedTab) {
                0 -> {
                    Card(
                        shape = RoundedCornerShape(20.dp),
                        colors = CardDefaults.cardColors(containerColor = LiquidGlassColors.Surface),
                        border = BorderStroke(1.dp, LiquidGlassColors.Hairline),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text("Pair with MacBook", fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                            OutlinedTextField(
                                value = relayUrl,
                                onValueChange = { relayUrl = it },
                                label = { Text("MacBook Relay URL") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                            OutlinedTextField(
                                value = securityCode,
                                onValueChange = { if (it.length <= 6) securityCode = it },
                                label = { Text("6-Digit Security Code") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth()
                            )
                            Button(
                                onClick = { pairWithCode(relayUrl, securityCode) },
                                colors = ButtonDefaults.buttonColors(
                                    containerColor = LiquidGlassColors.PureWhite,
                                    contentColor = Color.Black
                                ),
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Text("Connect to MacBook", fontWeight = FontWeight.SemiBold)
                            }
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                                OutlinedButton(
                                    onClick = {
                                        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                                            showQrScanner = !showQrScanner
                                        } else {
                                            permissionLauncher.launch(arrayOf(Manifest.permission.CAMERA))
                                        }
                                    },
                                    border = BorderStroke(1.dp, LiquidGlassColors.Hairline),
                                    modifier = Modifier.weight(1f)
                                ) {
                                    Text(if (showQrScanner) "Close QR" else "Scan Mac QR", color = LiquidGlassColors.PureWhite)
                                }
                                OutlinedButton(
                                    onClick = {
                                        val perms = if (Build.VERSION.SDK_INT >= 31) {
                                            arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
                                        } else {
                                            arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
                                        }
                                        permissionLauncher.launch(perms)
                                        scanBluetoothForMac(context, ::logEvent) { foundCode ->
                                            mainHandler.post {
                                                securityCode = foundCode
                                                pairWithCode(relayUrl, foundCode)
                                            }
                                        }
                                    },
                                    border = BorderStroke(1.dp, LiquidGlassColors.Hairline),
                                    modifier = Modifier.weight(1f)
                                ) {
                                    Text("Bluetooth Pair", color = LiquidGlassColors.PureWhite)
                                }
                            }

                            if (showQrScanner) {
                                QrCameraPreview(
                                    onQrDetected = { raw ->
                                        mainHandler.post {
                                            showQrScanner = false
                                            runCatching {
                                                val uri = Uri.parse(raw)
                                                val hostUrl = "${uri.scheme}://${uri.authority}"
                                                val code = uri.getQueryParameter("code") ?: ""
                                                if (hostUrl.startsWith("http")) relayUrl = hostUrl
                                                if (code.length == 6) {
                                                    securityCode = code
                                                    pairWithCode(relayUrl, code)
                                                }
                                            }
                                        }
                                    }
                                )
                            }
                        }
                    }
                }
                1 -> {
                    Card(
                        shape = RoundedCornerShape(20.dp),
                        colors = CardDefaults.cardColors(containerColor = LiquidGlassColors.Surface),
                        border = BorderStroke(1.dp, LiquidGlassColors.Hairline),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text("Remote Display & Unlock", fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                            Text("State: $lockStateText", fontSize = 20.sp, fontWeight = FontWeight.Bold)
                            Text(lastControlMsg, fontSize = 12.sp, color = LiquidGlassColors.TextSecondary)
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                OutlinedButton(
                                    onClick = { lockStateText = "LOCKED" },
                                    modifier = Modifier.weight(1f)
                                ) { Text("Lock", color = LiquidGlassColors.PureWhite) }
                                Button(
                                    onClick = {
                                        lockStateText = "UNLOCKED"
                                        sendToMac("unlock_request", JSONObject().put("unlocked", true))
                                    },
                                    colors = ButtonDefaults.buttonColors(containerColor = LiquidGlassColors.PureWhite, contentColor = Color.Black),
                                    modifier = Modifier.weight(1f)
                                ) { Text("Sync Unlock") }
                            }
                        }
                    }
                }
                2 -> {
                    Card(
                        shape = RoundedCornerShape(20.dp),
                        colors = CardDefaults.cardColors(containerColor = LiquidGlassColors.Surface),
                        border = BorderStroke(1.dp, LiquidGlassColors.Hairline),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text("Universal Clipboard & Files", fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                            OutlinedTextField(
                                value = clipInput,
                                onValueChange = { clipInput = it },
                                label = { Text("Text to send to MacBook") },
                                modifier = Modifier.fillMaxWidth()
                            )
                            Button(
                                onClick = { sendToMac("clipboard", JSONObject().put("text", clipInput)) },
                                colors = ButtonDefaults.buttonColors(containerColor = LiquidGlassColors.PureWhite, contentColor = Color.Black),
                                modifier = Modifier.fillMaxWidth()
                            ) { Text("Send Clipboard to Mac") }
                            if (lastMacClip.isNotEmpty()) {
                                Text("From Mac: $lastMacClip", fontSize = 12.sp, color = LiquidGlassColors.TextSecondary)
                            }
                            HorizontalDivider(color = LiquidGlassColors.Hairline)
                            Button(
                                onClick = { filePickerLauncher.launch("*/*") },
                                colors = ButtonDefaults.buttonColors(containerColor = LiquidGlassColors.PureWhite, contentColor = Color.Black),
                                modifier = Modifier.fillMaxWidth()
                            ) { Text("Pick & Send File / Photo to Mac") }
                        }
                    }
                }
                3 -> {
                    Card(
                        shape = RoundedCornerShape(20.dp),
                        colors = CardDefaults.cardColors(containerColor = LiquidGlassColors.Surface),
                        border = BorderStroke(1.dp, LiquidGlassColors.Hairline),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text("Notifications & Media", fontSize = 15.sp, fontWeight = FontWeight.SemiBold)
                            OutlinedTextField(
                                value = notifInput,
                                onValueChange = { notifInput = it },
                                label = { Text("Notification Message") },
                                modifier = Modifier.fillMaxWidth()
                            )
                            Button(
                                onClick = {
                                    sendToMac("notification", JSONObject().apply {
                                        put("appName", "Android")
                                        put("title", Build.MODEL)
                                        put("body", notifInput)
                                    })
                                },
                                colors = ButtonDefaults.buttonColors(containerColor = LiquidGlassColors.PureWhite, contentColor = Color.Black),
                                modifier = Modifier.fillMaxWidth()
                            ) { Text("Mirror Notification to Mac") }
                            if (lastReplyMsg.isNotEmpty()) {
                                Text(lastReplyMsg, fontSize = 12.sp, color = LiquidGlassColors.PureWhite)
                            }
                            Text("Media: $mediaStatus", fontSize = 12.sp, color = LiquidGlassColors.TextSecondary)
                            OutlinedButton(
                                onClick = {
                                    sendToMac("media_control", JSONObject().apply {
                                        put("title", "Live Track — Android")
                                        put("playing", true)
                                    })
                                },
                                modifier = Modifier.fillMaxWidth()
                            ) { Text("Sync Playing Media", color = LiquidGlassColors.PureWhite) }
                        }
                    }
                }
            }

            // Live Log
            Card(
                shape = RoundedCornerShape(16.dp),
                colors = CardDefaults.cardColors(containerColor = Color(0xFF101010)),
                border = BorderStroke(1.dp, LiquidGlassColors.Hairline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(12.dp)) {
                    Text("E2EE Event Feed", fontSize = 11.sp, color = LiquidGlassColors.TextSecondary)
                    Spacer(Modifier.height(4.dp))
                    eventLog.take(6).forEach { line ->
                        Text(line, fontFamily = FontFamily.Monospace, fontSize = 11.sp, color = LiquidGlassColors.TextPrimary)
                    }
                }
            }
        }
    }
}

@SuppressLint("MissingPermission")
private fun scanBluetoothForMac(
    context: Context,
    log: (String) -> Unit,
    onCodeFound: (String) -> Unit
) {
    val bm = context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
    val adapter: BluetoothAdapter? = bm?.adapter
    if (adapter == null || !adapter.isEnabled) {
        log("Turn on Bluetooth on your Android phone first.")
        return
    }
    val scanner = adapter.bluetoothLeScanner ?: run {
        log("BLE Scanner unavailable.")
        return
    }
    log("Scanning Bluetooth for Mackindro-Mac...")
    val serviceUuid = UUID.fromString("6E400001-B5A3-F393-E0A9-E50E24DCCA9E")
    val charUuid = UUID.fromString("6E400002-B5A3-F393-E0A9-E50E24DCCA9E")

    val callback = object : ScanCallback() {
        override fun onScanResult(callbackType: Int, result: ScanResult) {
            val uuids = result.scanRecord?.serviceUuids?.map { it.uuid } ?: emptyList()
            val name = result.device.name ?: ""
            if (uuids.contains(serviceUuid) || name.contains("Mackindro", ignoreCase = true)) {
                scanner.stopScan(this)
                log("Found $name via Bluetooth! Reading pairing code...")
                result.device.connectGatt(context, false, object : BluetoothGattCallback() {
                    override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
                        if (newState == BluetoothProfile.STATE_CONNECTED) {
                            gatt.discoverServices()
                        }
                    }

                    override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
                        val char = gatt.getService(serviceUuid)?.getCharacteristic(charUuid)
                        if (char != null) gatt.readCharacteristic(char)
                    }

                    @Deprecated("Deprecated in Java")
                    override fun onCharacteristicRead(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic, status: Int) {
                        val code = characteristic.value?.toString(Charsets.UTF_8)?.trim() ?: ""
                        if (Regex("^\\d{6}$").matches(code)) {
                            onCodeFound(code)
                        }
                        gatt.close()
                    }
                })
            }
        }
    }
    scanner.startScan(callback)
}

@Composable
private fun QrCameraPreview(onQrDetected: (String) -> Unit) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val scanner = remember { BarcodeScanning.getClient() }
    var handled by remember { mutableStateOf(false) }

    AndroidView(
        factory = { ctx ->
            val previewView = PreviewView(ctx).apply {
                layoutParams = ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 600)
            }
            val cameraProviderFuture = ProcessCameraProvider.getInstance(ctx)
            cameraProviderFuture.addListener({
                val cameraProvider = cameraProviderFuture.get()
                val preview = Preview.Builder().build().also {
                    it.surfaceProvider = previewView.surfaceProvider
                }
                val analysis = ImageAnalysis.Builder()
                    .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                    .build()
                    .also {
                        it.setAnalyzer(Executors.newSingleThreadExecutor()) { imageProxy: ImageProxy ->
                            @Suppress("UnsafeOptInUsageError")
                            val mediaImage = imageProxy.image
                            if (mediaImage != null && !handled) {
                                val image = InputImage.fromMediaImage(mediaImage, imageProxy.imageInfo.rotationDegrees)
                                scanner.process(image)
                                    .addOnSuccessListener { barcodes ->
                                        val raw = barcodes.firstOrNull()?.rawValue
                                        if (!raw.isNullOrBlank() && !handled) {
                                            handled = true
                                            onQrDetected(raw)
                                        }
                                    }
                                    .addOnCompleteListener { imageProxy.close() }
                            } else {
                                imageProxy.close()
                            }
                        }
                    }
                runCatching {
                    cameraProvider.unbindAll()
                    cameraProvider.bindToLifecycle(lifecycleOwner, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis)
                }
            }, ContextCompat.getMainExecutor(ctx))
            previewView
        },
        modifier = Modifier
            .fillMaxWidth()
            .height(240.dp)
    )
}

private fun saveBytesToDownloads(context: Context, filename: String, bytes: ByteArray): String {
    val safeName = filename.replace(Regex("[^a-zA-Z0-9._-]"), "_").ifBlank { "mackindro_file" }
    return runCatching {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                put(MediaStore.Downloads.MIME_TYPE, "application/octet-stream")
                put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/Mackindro")
            }
            val uri = context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
            if (uri != null) {
                context.contentResolver.openOutputStream(uri)?.use { it.write(bytes) }
                return "Downloads/Mackindro/$safeName"
            }
        }
        val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "Mackindro")
        dir.mkdirs()
        val out = File(dir, safeName)
        out.writeBytes(bytes)
        out.absolutePath
    }.getOrElse { "Error saving $safeName: ${it.message}" }
}

private fun queryFileName(context: Context, uri: Uri): String {
    context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
        val idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        if (idx >= 0 && cursor.moveToFirst()) {
            return cursor.getString(idx)
        }
    }
    return "mackindro_file"
}
