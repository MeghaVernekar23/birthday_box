"""backoffice per-booking price overrides (discounts)

Revision ID: f3a6d8b2c714
Revises: e7b2c9d4a1f6
Create Date: 2026-12-04 10:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'f3a6d8b2c714'
down_revision: Union[str, Sequence[str], None] = 'e7b2c9d4a1f6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'backoffice_line_overrides',
        sa.Column('override_id', sa.Integer(), primary_key=True),
        sa.Column('booking_id', sa.Integer(), sa.ForeignKey('bookings.booking_id', ondelete='CASCADE'), nullable=False),
        sa.Column('line_key', sa.String(), nullable=False),
        sa.Column('description', sa.String(), nullable=False),
        sa.Column('charged', sa.Float(), nullable=False),
        sa.Column('updated_at', sa.DateTime(), nullable=True),
        sa.UniqueConstraint('booking_id', 'line_key', name='uq_backoffice_override_line'),
    )
    op.create_index('ix_backoffice_line_overrides_override_id', 'backoffice_line_overrides', ['override_id'])
    op.create_index('ix_backoffice_line_overrides_booking_id', 'backoffice_line_overrides', ['booking_id'])


def downgrade() -> None:
    op.drop_index('ix_backoffice_line_overrides_booking_id', table_name='backoffice_line_overrides')
    op.drop_index('ix_backoffice_line_overrides_override_id', table_name='backoffice_line_overrides')
    op.drop_table('backoffice_line_overrides')
