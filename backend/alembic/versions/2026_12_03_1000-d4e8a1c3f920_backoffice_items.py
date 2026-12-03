"""backoffice items (price and profit per item)

Revision ID: d4e8a1c3f920
Revises: b91f0e6a2c57
Create Date: 2026-12-03 10:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'd4e8a1c3f920'
down_revision: Union[str, Sequence[str], None] = 'b91f0e6a2c57'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'backoffice_items',
        sa.Column('item_id', sa.Integer(), primary_key=True),
        sa.Column('name', sa.String(), nullable=False, unique=True),
        sa.Column('price', sa.Float(), nullable=False),
        sa.Column('profit', sa.Float(), nullable=False),
        sa.Column('created_at', sa.DateTime(), nullable=True),
    )
    op.create_index('ix_backoffice_items_item_id', 'backoffice_items', ['item_id'])


def downgrade() -> None:
    op.drop_index('ix_backoffice_items_item_id', table_name='backoffice_items')
    op.drop_table('backoffice_items')
