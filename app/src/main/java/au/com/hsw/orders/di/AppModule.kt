package au.com.hsw.orders.di

import android.content.Context
import androidx.room.Room
import au.com.hsw.orders.data.api.ApiClient
import au.com.hsw.orders.data.api.FakeApiClient
import au.com.hsw.orders.data.auth.AppleAuthProvider
import au.com.hsw.orders.data.auth.AuthProvider
import au.com.hsw.orders.data.auth.AuthRepository
import au.com.hsw.orders.data.auth.EmailAuthProvider
import au.com.hsw.orders.data.auth.GoogleAuthProvider
import au.com.hsw.orders.data.auth.StubAuthRepository
import au.com.hsw.orders.data.db.AppDatabase
import au.com.hsw.orders.data.db.HabitDao
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.android.qualifiers.ApplicationContext
import dagger.hilt.components.SingletonComponent
import javax.inject.Singleton

@Module
@InstallIn(SingletonComponent::class)
object AppModule {
    @Provides
    @Singleton
    fun apiClient(): ApiClient = FakeApiClient()

    @Provides
    @Singleton
    fun database(@ApplicationContext context: Context): AppDatabase =
        Room.databaseBuilder(context, AppDatabase::class.java, "app.db").build()

    @Provides
    fun habitDao(database: AppDatabase): HabitDao = database.habitDao()

    @Provides
    @Singleton
    fun authProviders(): List<AuthProvider> =
        listOf(EmailAuthProvider(), AppleAuthProvider(), GoogleAuthProvider())

    @Provides
    @Singleton
    fun authRepository(
        api: ApiClient,
        providers: List<@JvmSuppressWildcards AuthProvider>
    ): AuthRepository = StubAuthRepository(api, providers)
}
