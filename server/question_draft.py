"""Question text and answer validation shared by bank edits and candidate reviews."""
from __future__ import annotations

from typing import Any

from fastapi import HTTPException
from pydantic import BaseModel, Field, StrictBool, StrictInt, ValidationError, field_validator


class QuestionDraft(BaseModel):
    stem: str = Field(min_length=1, max_length=8192)
    options: list[str] = Field(min_length=2, max_length=4)
    answer: StrictInt = Field(ge=0, le=3)
    explain: str = Field(default="", max_length=8192)
    noShuffle: StrictBool = False

    @classmethod
    def saved_fields(cls, question: dict[str, Any]) -> dict[str, Any] | None:
        # Legacy reports may contain nulls or invalid drafts. A valid correction must still be allowed.
        try:
            return cls.model_validate({key: value for key, value in question.items() if value is not None}).model_dump()
        except ValidationError:
            return None

    @field_validator("stem", "explain")
    @classmethod
    def normalize_question_text(cls, value: str) -> str:
        return value.replace("\r\n", "\n").replace("\r", "\n").strip()

    @field_validator("options")
    @classmethod
    def normalize_options(cls, values: list[str]) -> list[str]:
        options = [cls.normalize_question_text(value) for value in values]
        if any(not 0 < len(value) <= 8192 for value in options) or len(set(options)) != len(options):
            raise ValueError("选项不能为空或重复，每个选项最多 8192 字符。")
        return options

    def fields(self) -> dict[str, Any]:
        if not self.stem or self.answer >= len(self.options):
            raise HTTPException(400, "请填写题干，并选择有效的正确选项。")
        return self.model_dump()
