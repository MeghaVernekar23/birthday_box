"""backoffice overrides remember the original price (discounts now change the booking)

Revision ID: a8c1e5f2b903
Revises: f3a6d8b2c714
Create Date: 2026-12-04 12:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'a8c1e5f2b903'
down_revision: Union[str, Sequence[str], None] = 'f3a6d8b2c714'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('backoffice_line_overrides') as batch:
        batch.add_column(sa.Column('listed', sa.Float(), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table('backoffice_line_overrides') as batch:
        batch.drop_column('listed')
