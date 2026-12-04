package au.com.hsw.orders.ui

import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.mlkit.vision.MlKitAnalyzer
import androidx.camera.view.CameraController
import androidx.camera.view.LifecycleCameraController
import androidx.camera.view.PreviewView
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import au.com.hsw.orders.ui.screens.HswDialog
import au.com.hsw.orders.ui.components.Muted
import au.com.hsw.orders.ui.theme.HswColor
import au.com.hsw.orders.ui.theme.HswSize
import com.google.mlkit.vision.barcode.BarcodeScanning

/**
 * Runs an action that uses the camera, asking for the permission first. The app declares CAMERA (for the scanner), so Android also requires it
 * to be granted before the system camera app can be opened for a photo.
 */
@Composable
fun rememberWithCamera(onDenied: () -> Unit): ((() -> Unit) -> Unit) {
    val context = LocalContext.current
    val denied by rememberUpdatedState(onDenied)
    var waiting by remember { mutableStateOf<(() -> Unit)?>(null) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        val action = waiting
        waiting = null
        if (granted) action?.invoke() else denied()
    }
    return { action ->
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) action()
        else { waiting = action; ask.launch(Manifest.permission.CAMERA) }
    }
}

private class ScanRequest(val onCode: (String) -> Unit, val onCancel: () -> Unit)

/** The in-app barcode scanner: one [read] opens a small camera box over the screen, and the first barcode seen closes it. */
class BarcodeScanner(val read: (onCancel: () -> Unit, onCode: (String) -> Unit) -> Unit)

@Composable
fun rememberBarcodeScanner(onMessage: (String) -> Unit): BarcodeScanner {
    var request by remember { mutableStateOf<ScanRequest?>(null) }
    var pending by remember { mutableStateOf<ScanRequest?>(null) }
    val withCamera = rememberWithCamera {
        onMessage("Allow the camera to scan, or type the item number instead.")
        pending?.onCancel?.invoke()
        pending = null
    }
    request?.let { r ->
        key(r) { ScanBox( // a fresh camera box for each read, so a scan session carries on
            onCode = { code -> request = null; r.onCode(code) },
            onClose = { request = null; r.onCancel() },
            onFail = { request = null; r.onCancel(); onMessage("The scanner could not start. Type the item number instead.") },
        ) }
    }
    return BarcodeScanner { onCancel, onCode ->
        pending = ScanRequest(onCode, onCancel)
        withCamera { request = pending; pending = null }
    }
}

@Composable
private fun ScanBox(onCode: (String) -> Unit, onClose: () -> Unit, onFail: () -> Unit) {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val code by rememberUpdatedState(onCode)
    val fail by rememberUpdatedState(onFail)
    val controller = remember { LifecycleCameraController(context) }
    DisposableEffect(owner) {
        val scanner = BarcodeScanning.getClient()
        val executor = ContextCompat.getMainExecutor(context)
        var done = false
        try {
            controller.cameraSelector = CameraSelector.DEFAULT_BACK_CAMERA
            controller.setEnabledUseCases(CameraController.IMAGE_ANALYSIS)
            controller.setImageAnalysisAnalyzer(
                executor,
                MlKitAnalyzer(listOf(scanner), ImageAnalysis.COORDINATE_SYSTEM_ORIGINAL, executor) { result ->
                    val value = result.getValue(scanner)?.firstNotNullOfOrNull { it.rawValue }
                    if (value != null && !done) { done = true; code(value) }
                },
            )
            controller.bindToLifecycle(owner)
        } catch (e: Exception) {
            fail()
        }
        onDispose {
            done = true
            controller.clearImageAnalysisAnalyzer()
            controller.unbind()
            scanner.close()
        }
    }
    HswDialog("Scan a barcode", onClose = onClose) {
        Box(Modifier.fillMaxWidth().aspectRatio(4f / 3f).clip(MaterialTheme.shapes.medium).background(HswColor.ink), contentAlignment = Alignment.Center) {
            AndroidView(
                factory = { c -> PreviewView(c).apply { implementationMode = PreviewView.ImplementationMode.COMPATIBLE; this.controller = controller } },
                modifier = Modifier.fillMaxWidth().aspectRatio(4f / 3f),
            )
            Box(Modifier.fillMaxWidth(0.8f).height(2.dp).background(HswColor.accentSoft)) // where to put the barcode
        }
        Muted("Hold the barcode on the line, inside the box.")
    }
}
