import json
import os
import sqlite3
from contextlib import asynccontextmanager, closing
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated

from fastapi import Depends, FastAPI, HTTPException, Query, Response, status
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field, field_validator

from common.auth import create_access_token, require_user, verify_password


DATABASE_PATH = Path(os.getenv("DATABASE_PATH", "/data/recipes.db"))
CORS_ORIGINS = [origin.strip() for origin in os.getenv("CORS_ORIGINS", "").split(",") if origin.strip()]
PASSWORD_HASHES = {
    "andrea": ("Andrea", os.getenv("ANDREA_PASSWORD_HASH", "")),
    "eduardo": ("eduardo", os.getenv("EDUARDO_PASSWORD_HASH", "")),
}
CurrentUser = Annotated[str, Depends(require_user)]


class LoginInput(BaseModel):
    username: str = Field(min_length=1, max_length=50)
    password: str = Field(min_length=1, max_length=200)


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    username: str


class Step(BaseModel):
    text: str = Field(min_length=1, max_length=2_000)
    image_url: str | None = Field(default=None, max_length=500)

    @field_validator("text")
    @classmethod
    def clean_text(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("El paso no puede estar vacío")
        return value

    @field_validator("image_url")
    @classmethod
    def validate_image_url(cls, value: str | None) -> str | None:
        if value and not value.startswith("/media/files/"):
            raise ValueError("La imagen debe pertenecer al servicio multimedia")
        return value


class RecipeInput(BaseModel):
    title: str = Field(min_length=1, max_length=140)
    description: str = Field(default="", max_length=1_500)
    servings: int | None = Field(default=None, ge=1, le=100)
    prep_minutes: int | None = Field(default=None, ge=1, le=10_000)
    ingredients: list[str] = Field(min_length=1, max_length=100)
    steps: list[Step] = Field(min_length=1, max_length=50)

    @field_validator("title", "description")
    @classmethod
    def clean_string(cls, value: str) -> str:
        return value.strip()

    @field_validator("title")
    @classmethod
    def title_must_not_be_blank(cls, value: str) -> str:
        if not value:
            raise ValueError("El título no puede estar vacío")
        return value

    @field_validator("ingredients")
    @classmethod
    def clean_ingredients(cls, values: list[str]) -> list[str]:
        cleaned = [item.strip() for item in values if item.strip()]
        if not cleaned:
            raise ValueError("Añade al menos un ingrediente")
        return cleaned


class Recipe(RecipeInput):
    id: int
    created_at: str
    updated_at: str


class RecipeSummary(BaseModel):
    id: int
    title: str
    description: str
    servings: int | None
    prep_minutes: int | None
    cover_image: str | None
    created_at: str


def connect() -> sqlite3.Connection:
    connection = sqlite3.connect(DATABASE_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    return connection


def initialise_database() -> None:
    DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
    with closing(connect()) as connection:
        connection.execute("PRAGMA journal_mode = WAL")
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS recipes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                servings INTEGER,
                prep_minutes INTEGER,
                ingredients_json TEXT NOT NULL,
                steps_json TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        connection.commit()


def validate_production_settings() -> None:
    if os.getenv("APP_ENV") != "production":
        return
    for username, (_, password_hash) in PASSWORD_HASHES.items():
        parts = password_hash.split(":")
        if len(parts) != 4 or parts[0] != "pbkdf2_sha256":
            raise RuntimeError(f"Falta un hash de contraseña válido para {username}")


def row_to_recipe(row: sqlite3.Row) -> Recipe:
    return Recipe(
        id=row["id"],
        title=row["title"],
        description=row["description"],
        servings=row["servings"],
        prep_minutes=row["prep_minutes"],
        ingredients=json.loads(row["ingredients_json"]),
        steps=json.loads(row["steps_json"]),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


@asynccontextmanager
async def lifespan(_: FastAPI):
    validate_production_settings()
    initialise_database()
    yield


app = FastAPI(title="Recetario API", version="1.0.0", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origins=CORS_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.post("/auth/login", response_model=LoginResponse)
def login(credentials: LoginInput) -> LoginResponse:
    user = PASSWORD_HASHES.get(credentials.username.strip().casefold())
    if user is None or not verify_password(credentials.password, user[1]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Usuario o contraseña incorrectos",
        )
    username = user[0]
    return LoginResponse(access_token=create_access_token(username), username=username)


@app.get("/auth/me")
def current_session(user: CurrentUser) -> dict[str, str]:
    return {"username": user}


@app.get("/recipes", response_model=list[RecipeSummary])
def list_recipes(
    _user: CurrentUser,
    search: Annotated[str, Query(max_length=100)] = "",
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> list[RecipeSummary]:
    query = "SELECT * FROM recipes"
    parameters: list[object] = []
    if search.strip():
        query += " WHERE title LIKE ? OR description LIKE ? OR ingredients_json LIKE ?"
        term = f"%{search.strip()}%"
        parameters.extend([term, term, term])
    query += " ORDER BY created_at DESC LIMIT ?"
    parameters.append(limit)

    with closing(connect()) as connection:
        rows = connection.execute(query, parameters).fetchall()

    summaries = []
    for row in rows:
        steps = json.loads(row["steps_json"])
        cover = next((step.get("image_url") for step in steps if step.get("image_url")), None)
        summaries.append(
            RecipeSummary(
                id=row["id"],
                title=row["title"],
                description=row["description"],
                servings=row["servings"],
                prep_minutes=row["prep_minutes"],
                cover_image=cover,
                created_at=row["created_at"],
            )
        )
    return summaries


@app.get("/recipes/{recipe_id}", response_model=Recipe)
def get_recipe(recipe_id: int, _user: CurrentUser) -> Recipe:
    with closing(connect()) as connection:
        row = connection.execute("SELECT * FROM recipes WHERE id = ?", (recipe_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Receta no encontrada")
    return row_to_recipe(row)


@app.post("/recipes", response_model=Recipe, status_code=status.HTTP_201_CREATED)
def create_recipe(recipe: RecipeInput, _user: CurrentUser) -> Recipe:
    now = datetime.now(timezone.utc).isoformat()
    with closing(connect()) as connection:
        cursor = connection.execute(
            """
            INSERT INTO recipes
                (title, description, servings, prep_minutes, ingredients_json, steps_json, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                recipe.title,
                recipe.description,
                recipe.servings,
                recipe.prep_minutes,
                json.dumps(recipe.ingredients, ensure_ascii=False),
                json.dumps([step.model_dump() for step in recipe.steps], ensure_ascii=False),
                now,
                now,
            ),
        )
        connection.commit()
        row = connection.execute("SELECT * FROM recipes WHERE id = ?", (cursor.lastrowid,)).fetchone()
    return row_to_recipe(row)


@app.put("/recipes/{recipe_id}", response_model=Recipe)
def update_recipe(recipe_id: int, recipe: RecipeInput, _user: CurrentUser) -> Recipe:
    now = datetime.now(timezone.utc).isoformat()
    with closing(connect()) as connection:
        cursor = connection.execute(
            """
            UPDATE recipes
            SET title = ?, description = ?, servings = ?, prep_minutes = ?,
                ingredients_json = ?, steps_json = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                recipe.title,
                recipe.description,
                recipe.servings,
                recipe.prep_minutes,
                json.dumps(recipe.ingredients, ensure_ascii=False),
                json.dumps([step.model_dump() for step in recipe.steps], ensure_ascii=False),
                now,
                recipe_id,
            ),
        )
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Receta no encontrada")
        connection.commit()
        row = connection.execute("SELECT * FROM recipes WHERE id = ?", (recipe_id,)).fetchone()
    return row_to_recipe(row)


@app.delete("/recipes/{recipe_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_recipe(recipe_id: int, _user: CurrentUser) -> Response:
    with closing(connect()) as connection:
        cursor = connection.execute("DELETE FROM recipes WHERE id = ?", (recipe_id,))
        if cursor.rowcount == 0:
            raise HTTPException(status_code=404, detail="Receta no encontrada")
        connection.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
