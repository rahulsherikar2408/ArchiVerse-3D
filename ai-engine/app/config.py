from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"
    node_backend_url: str = "http://127.0.0.1:5000"
    processing_timeout: int = 120
    ai_engine_internal_token: str = ""
    log_level: str = "INFO"
    max_image_dimension: int = 3200
    min_image_dimension: int = 500
    default_wall_height_meters: float = 3.15
    default_exterior_wall_thickness: float = 0.22
    default_interior_wall_thickness: float = 0.12
    default_door_height_meters: float = 2.2
    default_door_width_meters: float = 1.0
    default_window_height_meters: float = 1.2
    default_window_sill_meters: float = 0.9
    default_slab_thickness_meters: float = 0.18

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")


settings = Settings()
