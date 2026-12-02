package au.com.hsw.orders.ui.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp

// Sizes follow the web scale (--text-*: 1rem = 16sp). The page title is the brand's Light weight.
// Myriad Pro is the HSW face; until its licence is bundled, the system sans stands in (the web app uses Source Sans 3).
private val Face = FontFamily.SansSerif

val AppTypography = Typography(
    displaySmall = TextStyle(fontFamily = Face, fontWeight = FontWeight.Light, fontSize = 27.6.sp, lineHeight = 32.sp, letterSpacing = (-0.55).sp),
    headlineMedium = TextStyle(fontFamily = Face, fontWeight = FontWeight.Light, fontSize = 23.sp, lineHeight = 28.sp, letterSpacing = (-0.45).sp),
    titleLarge = TextStyle(fontFamily = Face, fontWeight = FontWeight.SemiBold, fontSize = 19.sp, lineHeight = 24.sp),
    titleMedium = TextStyle(fontFamily = Face, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, lineHeight = 22.sp),
    bodyLarge = TextStyle(fontFamily = Face, fontWeight = FontWeight.Normal, fontSize = 16.sp, lineHeight = 22.sp),
    bodyMedium = TextStyle(fontFamily = Face, fontWeight = FontWeight.Normal, fontSize = 14.sp, lineHeight = 20.sp),
    bodySmall = TextStyle(fontFamily = Face, fontWeight = FontWeight.Normal, fontSize = 12.sp, lineHeight = 16.sp),
    labelLarge = TextStyle(fontFamily = Face, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, lineHeight = 20.sp),
    labelMedium = TextStyle(fontFamily = Face, fontWeight = FontWeight.Medium, fontSize = 14.sp, lineHeight = 18.sp),
)
