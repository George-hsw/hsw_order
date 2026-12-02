package au.com.hsw.orders.ui.theme

import androidx.compose.material3.Typography
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontVariation
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import au.com.hsw.orders.R

// Sizes follow the web scale (--text-*: 1rem = 16sp). Hierarchy comes from size and colour; Light is kept for the large page title, as the
// web's --display-weight. The web's negative --tracking-display only on the large titles, never on small text.
// The face is Source Sans 3, the web's stand-in for Myriad Pro: Google Fonts' official variable font (google/fonts ofl/sourcesans3), SIL OFL 1.1,
// licence in licenses/SourceSans3-OFL.txt. It is bundled as shipped; cutting static weights from it would make a Modified Version under the OFL.
private fun weight(w: FontWeight) = Font(R.font.source_sans_3, w, variationSettings = FontVariation.Settings(FontVariation.weight(w.weight)))

val SourceSans3 = FontFamily(
    weight(FontWeight.Light),
    weight(FontWeight.Normal),
    weight(FontWeight.Medium),
    weight(FontWeight.SemiBold),
    weight(FontWeight.Bold),
)

private val Face = SourceSans3
private val Base = Typography() // Material's own sizes for the styles the web scale has no step for, set in the HSW face

val AppTypography = Typography(
    displayLarge = Base.displayLarge.copy(fontFamily = Face),
    displayMedium = Base.displayMedium.copy(fontFamily = Face),
    displaySmall = TextStyle(fontFamily = Face, fontWeight = FontWeight.Light, fontSize = 27.6.sp, lineHeight = 32.sp, letterSpacing = (-0.55).sp),
    headlineLarge = Base.headlineLarge.copy(fontFamily = Face),
    headlineMedium = TextStyle(fontFamily = Face, fontWeight = FontWeight.Normal, fontSize = 23.sp, lineHeight = 28.sp, letterSpacing = (-0.45).sp),
    headlineSmall = Base.headlineSmall.copy(fontFamily = Face),
    titleLarge = TextStyle(fontFamily = Face, fontWeight = FontWeight.SemiBold, fontSize = 19.sp, lineHeight = 24.sp),
    titleMedium = TextStyle(fontFamily = Face, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, lineHeight = 22.sp),
    titleSmall = Base.titleSmall.copy(fontFamily = Face),
    bodyLarge = TextStyle(fontFamily = Face, fontWeight = FontWeight.Normal, fontSize = 16.sp, lineHeight = 22.sp),
    bodyMedium = TextStyle(fontFamily = Face, fontWeight = FontWeight.Normal, fontSize = 14.sp, lineHeight = 20.sp),
    bodySmall = TextStyle(fontFamily = Face, fontWeight = FontWeight.Normal, fontSize = 12.sp, lineHeight = 16.sp),
    labelLarge = TextStyle(fontFamily = Face, fontWeight = FontWeight.SemiBold, fontSize = 16.sp, lineHeight = 20.sp),
    labelMedium = TextStyle(fontFamily = Face, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, lineHeight = 18.sp), // the web's label and .chip: 600
    labelSmall = Base.labelSmall.copy(fontFamily = Face),
)
