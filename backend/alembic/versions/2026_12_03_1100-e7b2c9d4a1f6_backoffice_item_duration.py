"""backoffice items: per-duration rows

Revision ID: e7b2c9d4a1f6
Revises: d4e8a1c3f920
Create Date: 2026-12-03 11:00:00

A package earns a different profit for 1 hr, 1.5 hr, 2 hr... so an item can now
carry a duration (NULL = any duration). Name alone is no longer unique; the
service keeps (name, duration) unique. The table is rebuilt because SQLite
can't drop the unnamed UNIQUE(name) constraint in place.
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'e7b2c9d4a1f6'
down_revision: Union[str, Sequence[str], None] = 'd4e8a1c3f920'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _create(table: str, with_duration: bool, unique_name: bool) -> None:
    cols = [
        sa.Column('item_id', sa.Integer(), primary_key=True),
        sa.Column('name', sa.String(), nullable=False, unique=unique_name),
        sa.Column('price', sa.Float(), nullable=False),
        sa.Column('profit', sa.Float(), nullable=False),
        sa.Column('created_at', sa.DateTime(), nullable=True),
    ]
    if with_duration:
        cols.insert(2, sa.Column('duration', sa.String(), nullable=True))
    op.create_table(table, *cols)


def upgrade() -> None:
    _create('backoffice_items_new', with_duration=True, unique_name=False)
    op.execute(
        "INSERT INTO backoffice_items_new (item_id, name, price, profit, created_at) "
        "SELECT item_id, name, price, profit, created_at FROM backoffice_items"
    )
    op.drop_index('ix_backoffice_items_item_id', table_name='backoffice_items')
    op.drop_table('backoffice_items')
    op.rename_table('backoffice_items_new', 'backoffice_items')
    op.create_index('ix_backoffice_items_item_id', 'backoffice_items', ['item_id'])


def downgrade() -> None:
    _create('backoffice_items_old', with_duration=False, unique_name=True)
    # Keep one row per name (the "any duration" one if present, else the first).
    op.execute(
        "INSERT INTO backoffice_items_old (item_id, name, price, profit, created_at) "
        "SELECT item_id, name, price, profit, created_at FROM backoffice_items b "
        "WHERE item_id = (SELECT item_id FROM backoffice_items b2 WHERE b2.name = b.name "
        "ORDER BY b2.duration IS NOT NULL, b2.item_id LIMIT 1)"
    )
    op.drop_index('ix_backoffice_items_item_id', table_name='backoffice_items')
    op.drop_table('backoffice_items')
    op.rename_table('backoffice_items_old', 'backoffice_items')
    op.create_index('ix_backoffice_items_item_id', 'backoffice_items', ['item_id'])
