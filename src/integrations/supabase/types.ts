export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "17.1"
  }
  public: {
    Tables: {
      audit_logs: {
        Row: {
          actor_id: string | null
          actor_link_id: string | null
          aksi: string
          created_at: string
          data: NonNullable<Json>
          entitas: string
          entitas_id: string | null
          id: number
        }
        ComputedFields: never
        Insert: {
          actor_id?: string | null
          actor_link_id?: string | null
          aksi: string
          created_at?: string
          data?: NonNullable<Json>
          entitas: string
          entitas_id?: string | null
          id?: never
        }
        Update: {
          actor_id?: string | null
          actor_link_id?: string | null
          aksi?: string
          created_at?: string
          data?: NonNullable<Json>
          entitas?: string
          entitas_id?: string | null
          id?: never
        }
        Relationships: []
      }
      driver_sessions: {
        Row: {
          created_at: string
          expires_at: string
          id: string
          link_id: string
          revoked_at: string | null
          shipment_id: string
          token_hash: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          expires_at: string
          id?: string
          link_id: string
          revoked_at?: string | null
          shipment_id: string
          token_hash: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          id?: string
          link_id?: string
          revoked_at?: string | null
          shipment_id?: string
          token_hash?: string
        }
        Relationships: [
          {
            foreignKeyName: "driver_sessions_link_id_fkey"
            columns: ["link_id"]
            isOneToOne: false
            referencedRelation: "pod_upload_links"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "driver_sessions_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "antrean_pod"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "driver_sessions_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      drivers: {
        Row: {
          aktif: boolean
          created_at: string
          hp: string
          id: string
          nama: string
          updated_at: string
          vendor_id: string | null
        }
        ComputedFields: never
        Insert: {
          aktif?: boolean
          created_at?: string
          hp: string
          id?: string
          nama: string
          updated_at?: string
          vendor_id?: string | null
        }
        Update: {
          aktif?: boolean
          created_at?: string
          hp?: string
          id?: string
          nama?: string
          updated_at?: string
          vendor_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "drivers_vendor_id_fkey"
            columns: ["vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
        ]
      }
      holidays: {
        Row: {
          keterangan: string
          tanggal: string
        }
        ComputedFields: never
        Insert: {
          keterangan?: string
          tanggal: string
        }
        Update: {
          keterangan?: string
          tanggal?: string
        }
        Relationships: []
      }
      message_templates: {
        Row: {
          isi: string
          kode: string
          placeholder: string[]
          updated_at: string
          updated_by: string | null
          wajib: string[]
        }
        ComputedFields: never
        Insert: {
          isi: string
          kode: string
          placeholder?: string[]
          updated_at?: string
          updated_by?: string | null
          wajib?: string[]
        }
        Update: {
          isi?: string
          kode?: string
          placeholder?: string[]
          updated_at?: string
          updated_by?: string | null
          wajib?: string[]
        }
        Relationships: []
      }
      messages_outbox: {
        Row: {
          created_at: string
          error: string | null
          id: string
          idempotency_key: string
          isi: string
          kejadian: string | null
          link_id: string | null
          link_versi: number | null
          next_attempt_at: string | null
          penerima: string
          saluran: Database["public"]["Enums"]["message_channel"]
          sent_at: string | null
          shipment_id: string | null
          status: Database["public"]["Enums"]["message_status"]
          templat: string
          upaya: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          error?: string | null
          id?: string
          idempotency_key: string
          isi: string
          kejadian?: string | null
          link_id?: string | null
          link_versi?: number | null
          next_attempt_at?: string | null
          penerima: string
          saluran: Database["public"]["Enums"]["message_channel"]
          sent_at?: string | null
          shipment_id?: string | null
          status?: Database["public"]["Enums"]["message_status"]
          templat: string
          upaya?: number
        }
        Update: {
          created_at?: string
          error?: string | null
          id?: string
          idempotency_key?: string
          isi?: string
          kejadian?: string | null
          link_id?: string | null
          link_versi?: number | null
          next_attempt_at?: string | null
          penerima?: string
          saluran?: Database["public"]["Enums"]["message_channel"]
          sent_at?: string | null
          shipment_id?: string | null
          status?: Database["public"]["Enums"]["message_status"]
          templat?: string
          upaya?: number
        }
        Relationships: [
          {
            foreignKeyName: "messages_outbox_link_id_fkey"
            columns: ["link_id"]
            isOneToOne: false
            referencedRelation: "pod_upload_links"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_outbox_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "antrean_pod"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "messages_outbox_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      otp_challenges: {
        Row: {
          attempts: number
          code_hash: string
          consumed_at: string | null
          created_at: string
          expires_at: string
          id: string
          link_id: string
        }
        ComputedFields: never
        Insert: {
          attempts?: number
          code_hash: string
          consumed_at?: string | null
          created_at?: string
          expires_at: string
          id?: string
          link_id: string
        }
        Update: {
          attempts?: number
          code_hash?: string
          consumed_at?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          link_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "otp_challenges_link_id_fkey"
            columns: ["link_id"]
            isOneToOne: false
            referencedRelation: "pod_upload_links"
            referencedColumns: ["id"]
          },
        ]
      }
      penjadwal_kecuali_uji: {
        Row: {
          awalan: string
          created_at: string
        }
        ComputedFields: never
        Insert: {
          awalan: string
          created_at?: string
        }
        Update: {
          awalan?: string
          created_at?: string
        }
        Relationships: []
      }
      pod_files: {
        Row: {
          created_at: string
          halaman: number
          id: string
          mime: string
          peringatan: string[]
          pod_id: string
          storage_path: string
          sumber: Database["public"]["Enums"]["upload_source"]
          ukuran: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          halaman: number
          id?: string
          mime: string
          peringatan?: string[]
          pod_id: string
          storage_path: string
          sumber: Database["public"]["Enums"]["upload_source"]
          ukuran: number
        }
        Update: {
          created_at?: string
          halaman?: number
          id?: string
          mime?: string
          peringatan?: string[]
          pod_id?: string
          storage_path?: string
          sumber?: Database["public"]["Enums"]["upload_source"]
          ukuran?: number
        }
        Relationships: [
          {
            foreignKeyName: "pod_files_pod_id_fkey"
            columns: ["pod_id"]
            isOneToOne: false
            referencedRelation: "antrean_pod"
            referencedColumns: ["pod_id"]
          },
          {
            foreignKeyName: "pod_files_pod_id_fkey"
            columns: ["pod_id"]
            isOneToOne: false
            referencedRelation: "pods"
            referencedColumns: ["id"]
          },
        ]
      }
      pod_originals: {
        Row: {
          cocok_dengan_foto: boolean
          created_at: string
          dicatat_oleh: string
          diterima_at: string
          id: string
          penerima: string
          shipment_id: string
        }
        ComputedFields: never
        Insert: {
          cocok_dengan_foto: boolean
          created_at?: string
          dicatat_oleh: string
          diterima_at: string
          id?: string
          penerima: string
          shipment_id: string
        }
        Update: {
          cocok_dengan_foto?: boolean
          created_at?: string
          dicatat_oleh?: string
          diterima_at?: string
          id?: string
          penerima?: string
          shipment_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pod_originals_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: true
            referencedRelation: "antrean_pod"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pod_originals_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: true
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      pod_reviews: {
        Row: {
          alasan_tolak: Database["public"]["Enums"]["reject_reason"] | null
          catatan: string | null
          checklist: NonNullable<Json>
          created_at: string
          exception_id: string | null
          id: string
          keputusan: string
          pod_id: string
          reviewer_id: string
        }
        ComputedFields: never
        Insert: {
          alasan_tolak?: Database["public"]["Enums"]["reject_reason"] | null
          catatan?: string | null
          checklist?: NonNullable<Json>
          created_at?: string
          exception_id?: string | null
          id?: string
          keputusan: string
          pod_id: string
          reviewer_id: string
        }
        Update: {
          alasan_tolak?: Database["public"]["Enums"]["reject_reason"] | null
          catatan?: string | null
          checklist?: NonNullable<Json>
          created_at?: string
          exception_id?: string | null
          id?: string
          keputusan?: string
          pod_id?: string
          reviewer_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "pod_reviews_exception_fk"
            columns: ["exception_id"]
            isOneToOne: false
            referencedRelation: "antrean_pod"
            referencedColumns: ["pengecualian_id"]
          },
          {
            foreignKeyName: "pod_reviews_exception_fk"
            columns: ["exception_id"]
            isOneToOne: false
            referencedRelation: "stamp_exceptions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pod_reviews_pod_id_fkey"
            columns: ["pod_id"]
            isOneToOne: false
            referencedRelation: "antrean_pod"
            referencedColumns: ["pod_id"]
          },
          {
            foreignKeyName: "pod_reviews_pod_id_fkey"
            columns: ["pod_id"]
            isOneToOne: false
            referencedRelation: "pods"
            referencedColumns: ["id"]
          },
        ]
      }
      pod_upload_links: {
        Row: {
          created_at: string
          created_by: string | null
          driver_id: string
          expires_at: string | null
          id: string
          pesan_versi: number | null
          revoked_at: string | null
          revoked_by: string | null
          saluran: Database["public"]["Enums"]["message_channel"] | null
          shipment_id: string
          status: Database["public"]["Enums"]["link_status"]
          versi: number
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          created_by?: string | null
          driver_id: string
          expires_at?: string | null
          id?: string
          pesan_versi?: number | null
          revoked_at?: string | null
          revoked_by?: string | null
          saluran?: Database["public"]["Enums"]["message_channel"] | null
          shipment_id: string
          status?: Database["public"]["Enums"]["link_status"]
          versi?: number
        }
        Update: {
          created_at?: string
          created_by?: string | null
          driver_id?: string
          expires_at?: string | null
          id?: string
          pesan_versi?: number | null
          revoked_at?: string | null
          revoked_by?: string | null
          saluran?: Database["public"]["Enums"]["message_channel"] | null
          shipment_id?: string
          status?: Database["public"]["Enums"]["link_status"]
          versi?: number
        }
        Relationships: [
          {
            foreignKeyName: "pod_upload_links_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: false
            referencedRelation: "drivers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pod_upload_links_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "antrean_pod"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pod_upload_links_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      pods: {
        Row: {
          alasan_tanpa_cap: string | null
          cap_tidak_tersedia: boolean
          catatan: string | null
          client_submission_id: string
          id: string
          link_id: string | null
          lokasi: Json | null
          nama_penerima: string
          shipment_id: string
          status: Database["public"]["Enums"]["photo_status"]
          sumber: Database["public"]["Enums"]["upload_source"]
          uploaded_at: string
          uploaded_by: string | null
          versi: number
        }
        ComputedFields: never
        Insert: {
          alasan_tanpa_cap?: string | null
          cap_tidak_tersedia?: boolean
          catatan?: string | null
          client_submission_id: string
          id?: string
          link_id?: string | null
          lokasi?: Json | null
          nama_penerima: string
          shipment_id: string
          status?: Database["public"]["Enums"]["photo_status"]
          sumber: Database["public"]["Enums"]["upload_source"]
          uploaded_at?: string
          uploaded_by?: string | null
          versi: number
        }
        Update: {
          alasan_tanpa_cap?: string | null
          cap_tidak_tersedia?: boolean
          catatan?: string | null
          client_submission_id?: string
          id?: string
          link_id?: string | null
          lokasi?: Json | null
          nama_penerima?: string
          shipment_id?: string
          status?: Database["public"]["Enums"]["photo_status"]
          sumber?: Database["public"]["Enums"]["upload_source"]
          uploaded_at?: string
          uploaded_by?: string | null
          versi?: number
        }
        Relationships: [
          {
            foreignKeyName: "pods_link_id_fkey"
            columns: ["link_id"]
            isOneToOne: false
            referencedRelation: "pod_upload_links"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pods_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "antrean_pod"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pods_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          created_at: string
          email: string
          id: string
          nama: string
          vendor_id: string | null
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          email: string
          id: string
          nama?: string
          vendor_id?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          nama?: string
          vendor_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_vendor_id_fkey"
            columns: ["vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
        ]
      }
      rate_limits: {
        Row: {
          jendela: string
          jumlah: number
          kunci: string
        }
        ComputedFields: never
        Insert: {
          jendela: string
          jumlah?: number
          kunci: string
        }
        Update: {
          jendela?: string
          jumlah?: number
          kunci?: string
        }
        Relationships: []
      }
      settings: {
        Row: {
          key: string
          updated_at: string
          updated_by: string | null
          value: NonNullable<Json>
        }
        ComputedFields: never
        Insert: {
          key: string
          updated_at?: string
          updated_by?: string | null
          value: NonNullable<Json>
        }
        Update: {
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: NonNullable<Json>
        }
        Relationships: []
      }
      shipments: {
        Row: {
          alamat: string
          arrival_at: string | null
          created_at: string
          cs_id: string | null
          customer: string
          driver_id: string | null
          id: string
          is_sample: boolean
          jumlah_koli: number
          no_job: string | null
          no_resi: string
          no_ti: string | null
          original_status: Database["public"]["Enums"]["original_status"]
          photo_status: Database["public"]["Enums"]["photo_status"]
          updated_at: string
          vendor_id: string | null
        }
        ComputedFields: never
        Insert: {
          alamat: string
          arrival_at?: string | null
          created_at?: string
          cs_id?: string | null
          customer: string
          driver_id?: string | null
          id?: string
          is_sample?: boolean
          jumlah_koli: number
          no_job?: string | null
          no_resi: string
          no_ti?: string | null
          original_status?: Database["public"]["Enums"]["original_status"]
          photo_status?: Database["public"]["Enums"]["photo_status"]
          updated_at?: string
          vendor_id?: string | null
        }
        Update: {
          alamat?: string
          arrival_at?: string | null
          created_at?: string
          cs_id?: string | null
          customer?: string
          driver_id?: string | null
          id?: string
          is_sample?: boolean
          jumlah_koli?: number
          no_job?: string | null
          no_resi?: string
          no_ti?: string | null
          original_status?: Database["public"]["Enums"]["original_status"]
          photo_status?: Database["public"]["Enums"]["photo_status"]
          updated_at?: string
          vendor_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "shipments_cs_id_fkey"
            columns: ["cs_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipments_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: false
            referencedRelation: "drivers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipments_vendor_id_fkey"
            columns: ["vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
        ]
      }
      stamp_exceptions: {
        Row: {
          alasan: string
          bukti_path: string | null
          catatan_keputusan: string | null
          created_at: string
          diajukan_oleh: string
          diputuskan_at: string | null
          diputuskan_oleh: string | null
          id: string
          pod_id: string
          status: Database["public"]["Enums"]["exception_status"]
        }
        ComputedFields: never
        Insert: {
          alasan: string
          bukti_path?: string | null
          catatan_keputusan?: string | null
          created_at?: string
          diajukan_oleh: string
          diputuskan_at?: string | null
          diputuskan_oleh?: string | null
          id?: string
          pod_id: string
          status?: Database["public"]["Enums"]["exception_status"]
        }
        Update: {
          alasan?: string
          bukti_path?: string | null
          catatan_keputusan?: string | null
          created_at?: string
          diajukan_oleh?: string
          diputuskan_at?: string | null
          diputuskan_oleh?: string | null
          id?: string
          pod_id?: string
          status?: Database["public"]["Enums"]["exception_status"]
        }
        Relationships: [
          {
            foreignKeyName: "stamp_exceptions_pod_id_fkey"
            columns: ["pod_id"]
            isOneToOne: false
            referencedRelation: "antrean_pod"
            referencedColumns: ["pod_id"]
          },
          {
            foreignKeyName: "stamp_exceptions_pod_id_fkey"
            columns: ["pod_id"]
            isOneToOne: false
            referencedRelation: "pods"
            referencedColumns: ["id"]
          },
        ]
      }
      tasks: {
        Row: {
          assigned_role: Database["public"]["Enums"]["app_role"] | null
          assigned_user: string | null
          closed_at: string | null
          created_at: string
          dedupe_key: string
          id: string
          jenis: string
          shipment_id: string | null
          status: string
        }
        ComputedFields: never
        Insert: {
          assigned_role?: Database["public"]["Enums"]["app_role"] | null
          assigned_user?: string | null
          closed_at?: string | null
          created_at?: string
          dedupe_key: string
          id?: string
          jenis: string
          shipment_id?: string | null
          status?: string
        }
        Update: {
          assigned_role?: Database["public"]["Enums"]["app_role"] | null
          assigned_user?: string | null
          closed_at?: string | null
          created_at?: string
          dedupe_key?: string
          id?: string
          jenis?: string
          shipment_id?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "tasks_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "antrean_pod"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tasks_shipment_id_fkey"
            columns: ["shipment_id"]
            isOneToOne: false
            referencedRelation: "shipments"
            referencedColumns: ["id"]
          },
        ]
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        ComputedFields: never
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      vendors: {
        Row: {
          aktif: boolean
          created_at: string
          hp_koordinator: string | null
          id: string
          nama: string
        }
        ComputedFields: never
        Insert: {
          aktif?: boolean
          created_at?: string
          hp_koordinator?: string | null
          id?: string
          nama: string
        }
        Update: {
          aktif?: boolean
          created_at?: string
          hp_koordinator?: string | null
          id?: string
          nama?: string
        }
        Relationships: []
      }
    }
    Views: {
      antrean_pod: {
        Row: {
          alamat: string | null
          arrival_at: string | null
          asli_lewat_batas: boolean | null
          belum_unggah_lewat_24j: boolean | null
          cs_id: string | null
          cs_nama: string | null
          customer: string | null
          diterima_hari_ini: boolean | null
          driver_id: string | null
          id: string | null
          jam_sejak_arrival: number | null
          jumlah_koli: number | null
          no_job: string | null
          no_resi: string | null
          no_ti: string | null
          original_deadline: string | null
          original_status: Database["public"]["Enums"]["original_status"] | null
          pengecualian_id: string | null
          pengecualian_status:
            | Database["public"]["Enums"]["exception_status"]
            | null
          photo_status: Database["public"]["Enums"]["photo_status"] | null
          pod_cap_tidak_tersedia: boolean | null
          pod_diterima_at: string | null
          pod_id: string | null
          pod_uploaded_at: string | null
          pod_versi: number | null
          siap_tagih: boolean | null
          skor_urgensi: number | null
          sopir_nama: string | null
          sopir_vendor: boolean | null
          tautan_aktif: boolean | null
          vendor_id: string | null
          vendor_nama: string | null
        }
        ComputedFields: never
        Relationships: [
          {
            foreignKeyName: "shipments_cs_id_fkey"
            columns: ["cs_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipments_driver_id_fkey"
            columns: ["driver_id"]
            isOneToOne: false
            referencedRelation: "drivers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipments_vendor_id_fkey"
            columns: ["vendor_id"]
            isOneToOne: false
            referencedRelation: "vendors"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Functions: {
      ajukan_pengecualian_cap: {
        Args: { _alasan: string; _bukti_path: string; _pod_id: string }
        Returns: string
      }
      atur_hp_koordinator_vendor: {
        Args: { _hp: string; _vendor_id: string }
        Returns: string
      }
      cabut_tautan_sopir: { Args: { _shipment_id: string }; Returns: undefined }
      create_shipment: { Args: { _row: Json }; Returns: string }
      create_vendor: { Args: { _nama: string }; Returns: string }
      ganti_sopir: {
        Args: { _driver_id: string; _shipment_id: string }
        Returns: undefined
      }
      hapus_hari_libur: { Args: { _tanggal: string }; Returns: undefined }
      hit_rate_limit: {
        Args: { _detik: number; _kunci: string; _maks: number }
        Returns: boolean
      }
      import_shipments: {
        Args: { _dry_run?: boolean; _rows: Json }
        Returns: Json
      }
      isi_templat_pesan: {
        Args: { _kode: string; _simulasi?: boolean; _vars: Json }
        Returns: string
      }
      laporan_pod: {
        Args: {
          _cs_id?: string
          _dari: string
          _sampai: string
          _vendor_id?: string
        }
        Returns: Json
      }
      mark_arrived: {
        Args: { _arrival_at?: string; _shipment_id: string }
        Returns: string
      }
      mode_pesan_efektif: { Args: Record<PropertyKey, never>; Returns: string }
      pengirim_ambil: {
        Args: { _batas?: number }
        Returns: {
          id: string
          idempotency_key: string
          is_sample: boolean
          isi: string
          link_id: string
          link_versi: number
          mode: string
          penerima: string
          saluran: Database["public"]["Enums"]["message_channel"]
          shipment_id: string
          templat: string
          upaya: number
        }[]
      }
      pengirim_cadangan_sms: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      pengirim_tandai: {
        Args: {
          _error?: string
          _id: string
          _ok: boolean
          _ulang_detik?: number
        }
        Returns: undefined
      }
      penjadwal_antre_tautan: {
        Args: {
          _link_id: string
          _mode?: string
          _tautan: string
          _versi: number
        }
        Returns: Json
      }
      penjadwal_jadwal: {
        Args: Record<PropertyKey, never>
        Returns: {
          active: boolean
          command: string
          jobname: string
          rahasia_ada: boolean
          schedule: string
        }[]
      }
      penjadwal_terbitkan_tautan: {
        Args: { _driver_id: string; _shipment_id: string }
        Returns: Json
      }
      penjadwal_tick: {
        Args: {
          _hanya?: string[]
          _langsung_sejak?: string
          _mode?: string
          _now?: string
        }
        Returns: Json
      }
      pod_staf_izin: {
        Args: { _aksi: string; _kiriman?: string; _shipment_id: string }
        Returns: undefined
      }
      putuskan_pengecualian_cap: {
        Args: { _catatan: string; _exception_id: string; _setuju: boolean }
        Returns: undefined
      }
      saluran_pesan: {
        Args: { _is_sample: boolean }
        Returns: Database["public"]["Enums"]["message_channel"]
      }
      set_user_role: {
        Args: {
          _grant: boolean
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: undefined
      }
      set_user_vendor: {
        Args: { _user_id: string; _vendor_id: string }
        Returns: undefined
      }
      sopir_buka: { Args: { _link_id: string; _versi: number }; Returns: Json }
      sopir_kirim: {
        Args: {
          _alasan_tanpa_cap: string
          _cap_tidak_tersedia: boolean
          _catatan: string
          _client_submission_id: string
          _halaman: Json
          _lokasi: Json
          _nama_penerima: string
          _session_hash: string
        }
        Returns: Json
      }
      sopir_otp_buat: {
        Args: { _code_hash: string; _link_id: string; _versi: number }
        Returns: Json
      }
      sopir_otp_cek: {
        Args: {
          _code_hash: string
          _link_id: string
          _session_hash: string
          _versi: number
        }
        Returns: Json
      }
      sopir_sesi: { Args: { _session_hash: string }; Returns: Json }
      sopir_status: { Args: { _session_hash: string }; Returns: Json }
      staf_kirim_pod: {
        Args: {
          _alasan_tanpa_cap: string
          _cap_tidak_tersedia: boolean
          _catatan: string
          _client_submission_id: string
          _halaman: Json
          _lokasi: Json
          _nama_penerima: string
          _shipment_id: string
        }
        Returns: Json
      }
      tambah_hari_libur: {
        Args: { _keterangan?: string; _tanggal: string }
        Returns: undefined
      }
      tandai_asli_diterima: {
        Args: {
          _cocok_dengan_foto: boolean
          _diterima_at: string
          _penerima: string
          _shipment_id: string
        }
        Returns: string
      }
      terbitkan_tautan_sopir: {
        Args: { _shipment_id: string; _ulang?: boolean }
        Returns: {
          link_id: string
          versi: number
        }[]
      }
      terima_pod: {
        Args: { _checklist: Json; _pod_id: string }
        Returns: string
      }
      tolak_pod: {
        Args: {
          _alasan: Database["public"]["Enums"]["reject_reason"]
          _catatan: string
          _pod_id: string
        }
        Returns: string
      }
      ubah_pengaturan: {
        Args: { _key: string; _value: Json }
        Returns: undefined
      }
      ubah_templat_pesan: {
        Args: { _isi: string; _kode: string }
        Returns: undefined
      }
    }
    Enums: {
      app_role:
        | "admin"
        | "supervisor_cs"
        | "cs"
        | "admin_trucking"
        | "vendor_koordinator"
      exception_status: "diajukan" | "disetujui" | "ditolak"
      link_status: "aktif" | "dicabut" | "kedaluwarsa" | "selesai"
      message_channel: "simulasi" | "whatsapp" | "sms"
      message_status: "antre" | "terkirim" | "gagal"
      original_status: "BELUM_DITERIMA" | "DITERIMA_KANTOR"
      photo_status:
        | "BELUM_DIUNGGAH"
        | "MENUNGGU_VERIFIKASI"
        | "DITERIMA"
        | "DITOLAK"
      reject_reason:
        | "buram"
        | "halaman_kurang"
        | "tanpa_tanda_tangan"
        | "tanpa_cap"
        | "resi_salah"
        | "lainnya"
      upload_source: "kamera" | "galeri" | "atas_nama_sopir"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: [
        "admin",
        "supervisor_cs",
        "cs",
        "admin_trucking",
        "vendor_koordinator",
      ],
      exception_status: ["diajukan", "disetujui", "ditolak"],
      link_status: ["aktif", "dicabut", "kedaluwarsa", "selesai"],
      message_channel: ["simulasi", "whatsapp", "sms"],
      message_status: ["antre", "terkirim", "gagal"],
      original_status: ["BELUM_DITERIMA", "DITERIMA_KANTOR"],
      photo_status: [
        "BELUM_DIUNGGAH",
        "MENUNGGU_VERIFIKASI",
        "DITERIMA",
        "DITOLAK",
      ],
      reject_reason: [
        "buram",
        "halaman_kurang",
        "tanpa_tanda_tangan",
        "tanpa_cap",
        "resi_salah",
        "lainnya",
      ],
      upload_source: ["kamera", "galeri", "atas_nama_sopir"],
    },
  },
} as const
