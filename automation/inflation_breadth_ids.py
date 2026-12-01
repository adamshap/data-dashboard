"""Dependency-free identifiers for the pre-install release-calendar gate."""
PCE_IDS = tuple('pce_breadth_' + w + '_' + t for w in ('raw', 'weighted') for t in ('ge3', 'ge4', 'lt0'))
CPI_IDS = tuple('cpi_breadth_' + w + '_' + t for w in ('raw', 'weighted') for t in ('ge3', 'ge4', 'lt0'))
