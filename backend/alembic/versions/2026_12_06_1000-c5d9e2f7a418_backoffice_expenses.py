"""backoffice expenses (fixed monthly costs like rent, and one-off costs)

Revision ID: c5d9e2f7a418
Revises: a8c1e5f2b903
Create Date: 2026-12-06 10:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'c5d9e2f7a418'
down_revision: Union[str, Sequence[str], None] = 'a8c1e5f2b903'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        'backoffice_expenses',
        sa.Column('expense_id', sa.Integer(), primary_key=True),
        sa.Column('name', sa.String(), nullable=False),
        sa.Column('amount', sa.Float(), nullable=False),
        sa.Column('kind', sa.String(), nullable=False),
        sa.Column('start_month', sa.String(), nullable=False),
        sa.Column('end_month', sa.String(), nullable=True),
        sa.Column('created_at', sa.DateTime(), nullable=True),
    )
    op.create_index('ix_backoffice_expenses_expense_id', 'backoffice_expenses', ['expense_id'])


def downgrade() -> None:
    op.drop_index('ix_backoffice_expenses_expense_id', table_name='backoffice_expenses')
    op.drop_table('backoffice_expenses')
