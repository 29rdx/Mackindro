package com.mackindro.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.mackindro.app.theme.LiquidGlassColors
import com.mackindro.app.theme.MackindroTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MackindroTheme {
                MackindroHomeScreen()
            }
        }
    }
}

@Composable
fun MackindroHomeScreen() {
    var securityCode by remember { mutableStateOf("") }
    var statusText by remember { mutableStateOf("Ready to pair via QR, Bluetooth, or Gmail") }
    var clipboardSync by remember { mutableStateOf(true) }
    var remoteUnlock by remember { mutableStateOf(true) }
    var notificationMirror by remember { mutableStateOf(true) }

    Surface(
        modifier = Modifier.fillMaxSize(),
        color = LiquidGlassColors.Background
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Text(
                text = "MACKINDRO",
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 3.sp,
                color = LiquidGlassColors.PureWhite
            )
            Text(
                text = statusText,
                fontSize = 12.sp,
                color = LiquidGlassColors.TextSecondary
            )

            // Frosted Glass Pairing Card
            Card(
                shape = RoundedCornerShape(20.dp),
                colors = CardDefaults.cardColors(containerColor = LiquidGlassColors.SurfaceElevated),
                border = BorderStroke(1.dp, LiquidGlassColors.Hairline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(18.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Text(
                        text = "Pair with MacBook",
                        fontSize = 16.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = LiquidGlassColors.PureWhite
                    )
                    OutlinedTextField(
                        value = securityCode,
                        onValueChange = { if (it.length <= 6) securityCode = it },
                        label = { Text("6-Digit Security Code") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Button(
                            onClick = { statusText = "Paired with MacBook via Security Code ($securityCode)" },
                            colors = ButtonDefaults.buttonColors(
                                containerColor = LiquidGlassColors.PureWhite,
                                contentColor = Color.Black
                            ),
                            modifier = Modifier.weight(1f)
                        ) {
                            Text("Connect")
                        }
                        OutlinedButton(
                            onClick = { statusText = "QR Scanner ready — point at MacBook screen" },
                            border = BorderStroke(1.dp, LiquidGlassColors.Hairline),
                            modifier = Modifier.weight(1f)
                        ) {
                            Text("Scan QR", color = LiquidGlassColors.PureWhite)
                        }
                    }
                    OutlinedButton(
                        onClick = { statusText = "Scanning Bluetooth Low Energy peripherals..." },
                        border = BorderStroke(1.dp, LiquidGlassColors.Hairline),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text("Pair via Bluetooth / Gmail", color = LiquidGlassColors.PureWhite)
                    }
                }
            }

            // Continuity Toggles Card
            Card(
                shape = RoundedCornerShape(20.dp),
                colors = CardDefaults.cardColors(containerColor = LiquidGlassColors.Surface),
                border = BorderStroke(1.dp, LiquidGlassColors.Hairline),
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(modifier = Modifier.padding(18.dp)) {
                    Text(
                        text = "Continuity Services",
                        fontSize = 15.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = LiquidGlassColors.PureWhite
                    )
                    Spacer(Modifier.height(10.dp))
                    FeatureToggleRow("Universal Clipboard (E2EE)", clipboardSync) { clipboardSync = it }
                    FeatureToggleRow("Remote Display & Unlock", remoteUnlock) { remoteUnlock = it }
                    FeatureToggleRow("Notification & Call Mirroring", notificationMirror) { notificationMirror = it }
                }
            }

            Spacer(Modifier.weight(1f))

            Text(
                text = "MONOCHROMATIC LIQUID GLASS • AES-256-GCM",
                fontFamily = FontFamily.Monospace,
                fontSize = 10.sp,
                color = LiquidGlassColors.TextSecondary,
                modifier = Modifier.align(Alignment.CenterHorizontally)
            )
        }
    }
}

@Composable
private fun FeatureToggleRow(label: String, checked: Boolean, onCheckedChange: (Boolean) -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically
    ) {
        Text(label, fontSize = 13.sp, color = LiquidGlassColors.TextPrimary)
        Switch(checked = checked, onCheckedChange = onCheckedChange)
    }
}
