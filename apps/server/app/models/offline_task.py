"""
@description 离线任务历史记录模型
@responsibility 记录离线下载任务的完整生命周期
"""

from sqlalchemy import Column, Integer, String, DateTime, Text
from sqlalchemy.sql import func
from datetime import datetime
from app.core.database import Base


class OfflineTask(Base):
    """
    离线任务数据库模型，记录每个下载任务的完整生命周期信息。

    包括任务的 info_hash、目标媒体库、状态、完成时间和错误信息等。
    info_hash 允许为空，以支持特殊格式的磁力链接。
    """
    __tablename__ = "offline_task"

    id = Column(Integer, primary_key=True, autoincrement=True)
    # BT 任务的 info_hash（40 位 hex），允许为 NULL（如异常磁力链接解析失败时）
    # SQLite / PostgreSQL 的 UNIQUE 约束允许多个 NULL，同时保证非空 info_hash 唯一
    info_hash = Column(String(64), nullable=True, unique=True)
    name = Column(String(512))
    library_name = Column(String(255))
    status = Column(String(50))
    add_time = Column(DateTime)
    complete_time = Column(DateTime, nullable=True)
    error_message = Column(Text, nullable=True)
    created_at = Column(DateTime, default=datetime.now)
    updated_at = Column(DateTime, default=datetime.now, onupdate=datetime.now)
