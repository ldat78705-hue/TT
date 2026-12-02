import React, { useState, useRef, useEffect } from 'react';
import { Button } from './Button';
import { useToast } from '../../hooks/useToast';
import { sllScanGroups } from '../../services/api';

interface ZaloGroupPickerProps {
    onSelect: (groupId: string, groupName: string) => void;
    disabled?: boolean;
}

/**
 * Shared Zalo SLL group scanner and dropdown selector used by Class settings and Auto-Payment settings.
 */
export const ZaloGroupPicker: React.FC<ZaloGroupPickerProps> = ({ onSelect, disabled = false }) => {
    const { toast } = useToast();
    const [groups, setGroups] = useState<{ id: string; name: string }[]>([]);
    const [isScanning, setIsScanning] = useState(false);
    const [showDropdown, setShowDropdown] = useState(false);
    const [search, setSearch] = useState('');
    const dropdownRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
                setShowDropdown(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const handleScan = async () => {
        if (disabled) return;
        setIsScanning(true);
        try {
            const result = await sllScanGroups();
            if (result.ok && result.groups) {
                setGroups(result.groups);
                setShowDropdown(true);
                if (result.groups.length === 0) {
                    toast.info('Không tìm thấy nhóm Zalo nào');
                }
            } else {
                toast.error(result.error || 'Không quét được nhóm');
            }
        } catch (e: any) {
            toast.error(e.message || 'Lỗi kết nối SLL');
        } finally {
            setIsScanning(false);
        }
    };

    const filtered = groups.filter(g =>
        g.name.toLowerCase().includes(search.toLowerCase()) || g.id.includes(search)
    );

    return (
        <div className="relative" ref={dropdownRef}>
            <Button type="button" variant="secondary" size="sm" onClick={handleScan} isLoading={isScanning} disabled={disabled}>
                🔍 Quét nhóm
            </Button>
            {showDropdown && groups.length > 0 && (
                <div className="absolute right-0 top-full mt-1 w-80 max-h-64 overflow-auto bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-lg shadow-xl z-50">
                    <div className="sticky top-0 bg-white dark:bg-gray-800 p-2 border-b border-gray-200 dark:border-gray-700">
                        <input
                            type="text"
                            value={search}
                            onChange={e => setSearch(e.target.value)}
                            className="form-input text-xs w-full"
                            placeholder="🔍 Tìm nhóm..."
                            autoFocus
                        />
                    </div>
                    {filtered.map(g => (
                        <button
                            key={g.id}
                            type="button"
                            className="w-full text-left px-3 py-2 text-sm hover:bg-indigo-50 dark:hover:bg-indigo-900/30 border-b border-gray-100 dark:border-gray-700 last:border-0"
                            onClick={() => {
                                onSelect(g.id, g.name);
                                setShowDropdown(false);
                                toast.success(`Đã chọn nhóm: ${g.name}`);
                            }}
                        >
                            <div className="font-medium truncate">{g.name}</div>
                            <div className="text-xs text-gray-400 font-mono">{g.id}</div>
                        </button>
                    ))}
                    {filtered.length === 0 && (
                        <p className="text-xs text-gray-400 text-center py-3">Không tìm thấy</p>
                    )}
                </div>
            )}
        </div>
    );
};
